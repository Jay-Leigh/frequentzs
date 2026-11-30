import { channelsFromCentre, defaultGlide, MAX_STAGES, validToneFrequency } from './sessions.mjs';
import { remainingText } from './presets.mjs';

function splitCells(line, delimiter) {
  if (delimiter === '|') return line.trim().replace(/^\||\|$/g, '').split('|').map(cell => cell.trim());
  const cells = [];
  let text = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const character = line[i];
    if (character === '"' && quoted && line[i + 1] === '"') {
      text += '"';
      i++;
    } else if (character === '"') {
      quoted = !quoted;
    } else if (character === delimiter && !quoted) {
      cells.push(text.trim());
      text = '';
    } else {
      text += character;
    }
  }
  if (quoted) throw Error('A table cell has an unclosed quote.');
  cells.push(text.trim());
  return cells;
}

function frequency(value = '') {
  const match = /^([+−-]?\d+(?:\.\d+)?)\s*(?:hz)?$/i.exec(value);
  return match ? Number(match[1].replace('−', '-')) : NaN;
}

function seconds(value = '', defaultUnit = 's') {
  const clock = /^(\d+):([0-5]\d)$/.exec(value);
  if (clock) return Number(clock[1]) * 60 + Number(clock[2]);
  const quantity = /^(\d+(?:\.\d+)?)\s*(s|sec(?:onds?)?|m|min(?:utes?)?)?$/i.exec(value);
  if (!quantity) return NaN;
  const unit = quantity[2] ?? defaultUnit;
  return Number(quantity[1]) * (/^m/i.test(unit) ? 60 : 1);
}

function timeRange(value) {
  const [start, end, extra] = value.split(/\s*[-–—]\s*/);
  if (!end || extra) return [];
  const unit = /m(?:in(?:utes?)?)?$/i.test(end) ? 'min' : 's';
  return [seconds(start, unit), seconds(end, unit)];
}

export function parseStageTable(input) {
  const lines = input.trim().split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const header = lines.shift() ?? '';
  const delimiter = header.includes('\t') ? '\t' : header.includes('|') && !header.includes(',') ? '|' : ',';
  const headings = splitCells(header, delimiter).map(cell => cell.toLowerCase());
  const find = pattern => headings.findIndex(heading => pattern.test(heading));
  const time = find(/^(time|range)$/);
  const duration = find(/^duration(?:\b|$)/);
  const left = find(/^left(?:\b|$)/);
  const right = find(/^right(?:\b|$)/);
  const centre = find(/^cent(?:re|er)(?:\b|$)/);
  const beat = find(/^(beat|difference)(?:\b|$)/);
  const name = find(/^(purpose|stage|name)(?:\b|$)/);
  const glide = find(/^glide(?:\b|$)/);
  if ((time < 0 && duration < 0) || ((left < 0 || right < 0) && (beat < 0 || (left < 0 && centre < 0)))) {
    throw Error('Use Time or Duration, plus Left and Right. You can also use Centre and Beat, or Left and Beat.');
  }
  const rows = lines.map(line => splitCells(line, delimiter)).filter(row => !row.every(cell => /^:?-+:?$/.test(cell)));
  if (!rows.length || rows.length > MAX_STAGES) throw Error('Paste between 1 and ' + MAX_STAGES + ' stage rows.');

  let previousEnd = 0;
  return rows.map((row, index) => {
    const number = index + 1;
    let length = seconds(row[duration], /\bmin/.test(headings[duration] ?? '') ? 'min' : 's');
    if (time >= 0) {
      const [start, end] = timeRange(row[time] ?? '');
      if (start !== previousEnd) throw Error('Stage ' + number + ' must start where the previous stage ends.');
      length = end - start;
    }
    if (!Number.isInteger(length) || length < 1 || previousEnd + length > 86400) {
      throw Error('Stage ' + number + ' needs a whole-second duration within the 24-hour limit.');
    }
    previousEnd += length;

    let low = frequency(row[left]);
    let high = frequency(row[right]);
    const difference = frequency(row[beat]);
    if (right < 0 && left >= 0) high = low + difference;
    if (left < 0 && right < 0) [low, high] = channelsFromCentre(frequency(row[centre]), difference);
    if (![low, high].every(validToneFrequency)) throw Error('Stage ' + number + ' needs tones between 20 and 20,000 Hz.');
    if (beat >= 0 && (!Number.isFinite(difference) || Math.abs(Math.abs(high - low) - Math.abs(difference)) > 0.00001)) {
      throw Error('Stage ' + number + ' has a beat that disagrees with its frequencies.');
    }
    const transition = index === 0 ? 0 : row[glide] ? seconds(row[glide]) : defaultGlide(length);
    if (!Number.isFinite(transition) || transition < 0 || transition >= length) {
      throw Error('Stage ' + number + ' needs a glide shorter than its duration.');
    }
    const label = (row[name] ?? '').replace(/^'(?=[=+@-])/, '').slice(0, 40);
    return { seconds: length, left: low, right: high, glide: transition, name: label };
  });
}

export function stageTableCsv(stages) {
  let time = 0;
  const rows = stages.map(stage => {
    const range = remainingText(time) + '–' + remainingText(time + stage.seconds);
    time += stage.seconds;
    const difference = Math.round(Math.abs(stage.right - stage.left) * 1e6) / 1e6;
    const label = '"' + (stage.name ?? '').replace(/^[=+@-]/, "'$&").replaceAll('"', '""').replace(/\r?\n/g, ' ') + '"';
    return [range, difference, stage.left, stage.right, label, stage.glide].join(',');
  });
  return ['Time,Beat,Left,Right,Purpose,Glide (seconds)', ...rows].join('\n') + '\n';
}
