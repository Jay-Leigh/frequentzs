# FrequentZs setup and migration

This ZIP contains the complete browser app with the live background Mixer, 24-hour listening check, sourced frequency guide, desktop and tablet layout and themed option pickers, including the Journey editor, monochrome graphs, audio engine, built-in presets, app icons and offline files. It also includes the test suite and a GitHub Pages workflow. The `dist/` folder contains readable HTML, CSS and JavaScript and is ready to host. It needs no build, backend, API key or ChatGPT subscription.

## 1. Back up your saved items before switching URLs

On the current FrequentZs site, open **Session library → Backup → Download backup**. Save the JSON outside your repository. The file contains your saved Sessions, Journeys, reusable tones and audio clips referenced by those sessions. If the backup exceeds the app’s 50 MB limit, download individual session definitions and audio files. Keep any recordings or imported audio you want to retain separately if they are not attached to a saved session.

After opening the app at its new address, use **Session library → Backup → Restore backup** and check that the items play. Repeat this from inside the installed app if it opens with an empty library. Home pins, history and mixer or device preferences can be set again. The code ZIP contains built-in presets and no personal library data.

## 2. Run it on your computer

Extract the ZIP and open a terminal in `FrequentZs`, the folder that contains this guide. On Windows with Python installed, run:

```powershell
py -m http.server 8080 --bind 127.0.0.1 --directory dist
```

On macOS or Linux, use `python3` in place of `py`. Open `http://localhost:8080` in Chrome, Edge or Safari. Use the local HTTP server so JavaScript modules and the service worker can load. To run the automated suite, install a supported Node.js LTS version and run `node --test` from the same folder.

## 3. Update your existing GitHub Pages site

For the FrequentZs site already publishing from `main → /docs`, upload the included `docs` folder to the repository root and commit to `main`. GitHub should show `docs/index.html`, `docs/workspace.css`, `docs/sw.js` and `docs/studio-v2/player.mjs` and `docs/studio-v2/audio-deck.mjs`. Use the Pages output URL once the deployment finishes. The packaged `docs/` is a copy of `dist/` ready for this setup, so use `dist/` for development and copy it to `docs/` when preparing future branch-based uploads.

For a fresh repository or your own hosting, use the options below.

Create a separate repository called `frequentzs` in your GitHub account. On GitHub Free, this requires a public repository and publishes the app publicly. Your existing website can keep its own repository, settings and address. The usual address for this second project is `https://YOUR-USERNAME.github.io/frequentzs/`. Use the URL reported by GitHub once deployed, especially if you already use a custom domain. For another static host, use `dist/` as the publish folder on HTTPS and leave the build command empty.

### With Git and automatic deployment

1. Create the new repository on GitHub with no initial README, licence or `.gitignore`. Leave your existing site’s repository and DNS as they are.
2. In the extracted `FrequentZs` folder, run the following after replacing `YOUR-USERNAME`:

   ```sh
   git init -b main
   git add README.md SETUP.md dist tests .github
   git commit -m "Add FrequentZs"
   git remote add origin https://github.com/YOUR-USERNAME/frequentzs.git
   git push -u origin main
   ```

3. In the new repository, open **Settings → Pages**. Under **Build and deployment**, set **Source** to **GitHub Actions**.
4. Open **Actions → Deploy FrequentZs to GitHub Pages → Run workflow** and select `main`. The initial push can run before Pages is enabled, so use this manual run after setting the source. The workflow tests the source and publishes `dist/`. Subsequent pushes to `main` deploy automatically. Find the published URL in **Settings → Pages** or the workflow deployment.

### Through the GitHub website alone

1. Create the separate `frequentzs` repository with an initial README so that `main` is available.
2. Choose **Add file → Upload files**. Open `dist/` on your computer and drag **everything inside it**, including the `studio-v2` folder, into the upload area. Commit those files to `main`. Check that `index.html`, `app.webmanifest`, `sw.js` and the `studio-v2` folder are directly at the repository root.
3. Open **Settings → Pages → Deploy from a branch**, select `main` and `/ (root)`, then save. When updating through this route, upload the changed files to the same paths.

Leave your JSON backup out of either repository. Once your new URL works, restore the backup there and update your bookmarks and home-screen icons to use the new address.

[GitHub Pages setup](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site) · [Uploading on GitHub](https://docs.github.com/en/repositories/working-with-files/managing-files/adding-a-file-to-a-repository)

## 4. Install it on Android and iPhone

Use the published HTTPS address and open it directly in the phone’s full browser. The ZIP already includes the manifest, home-screen icons and offline service worker. Wait until the app says **Offline ready** before testing it without internet access.

| Device | Install steps |
| --- | --- |
| Android | In Chrome, open the menu and choose **Install and create shortcut → Install**, or **Add to Home screen → Install** if your version uses that label. |
| iPhone | In Safari, open **Share → Add to Home Screen**. Turn on **Open as Web App** if it appears, then tap **Add**. |

If Android only offers **Create shortcut**, confirm you’re in Chrome itself at the final HTTPS address. Reopen after the page finishes loading and check for **Offline ready**. In the GitHub repository, confirm the manifest, icons and service worker were uploaded at the paths listed above.

Use the installed icon to launch the app. Run a short Session or Journey, then test with aeroplane mode on. Test screen-lock playback separately on each phone before relying on it. If a phone pauses the web app on lock, export the session as a WAV and play it in a local audio player that supports the lock screen. Use the desktop browser for full-session exports if your phone cannot save a large WAV, then transfer the file to the phone.

[Android installation](https://support.google.com/chrome/answer/9658361?co=GENIE.Platform%3DAndroid&hl=en) · [iPhone installation](https://support.apple.com/guide/iphone/open-as-web-app-iphea86e5236/ios)

## 5. Optional native Android and iOS projects

The home-screen web app is the quickest route. If you need an Android APK or an iOS build, Capacitor can bundle the same `dist/` locally. Build Android on Windows or macOS with Android Studio. For iPhone, use a Mac with Xcode. Follow the Capacitor 8 environment setup for supported versions of Node.js and the platform tooling.

From the extracted `FrequentZs` folder, initialise a Capacitor project. Use a unique reverse-domain app ID you control in place of the example ID before distributing it.

```sh
npm init -y
npm install @capacitor/core@8
npm install -D @capacitor/cli@8
npx cap init FrequentZs com.example.frequentzs --web-dir dist
```

On Windows or macOS for Android:

```sh
npm install @capacitor/android@8
npx cap add android
npx cap sync android
npx cap open android
```

On a Mac for iPhone:

```sh
npm install @capacitor/ios@8
npx cap add ios
npx cap sync ios
npx cap open ios
```

Run on a physical phone from Android Studio or Xcode. Sync the relevant platform again after changing `dist/`. Before distributing native builds, configure signing, native app icons and microphone permissions for voice recording. Test playback, recording, file downloads and backups in each platform’s WebView. A wrapper alone does not guarantee locked-screen playback. If that is required, build a native audio backend for the generated audio, using an Android Media3 playback service and the iOS playback audio session and background mode, then test route changes and interruptions as well as screen lock. This ZIP contains the web app and source guide. Native binaries and store submissions are separate builds.

[Capacitor setup](https://capacitorjs.com/docs/getting-started) · [Environment requirements](https://capacitorjs.com/docs/getting-started/environment-setup) · [Android background playback](https://developer.android.com/media/media3/session/background-playback) · [iOS background playback](https://developer.apple.com/documentation/avfoundation/configuring-your-app-for-media-playback)
