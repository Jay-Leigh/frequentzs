# FrequentZs source and preview

Before inspecting or editing the app, check the worktree with `git status --short --branch`, fetch `origin main`, and fast-forward a clean local `main` with `git pull --ff-only origin main`. Base new work on the fetched `origin/main` commit in https://github.com/Jay-Leigh/frequentzs. If there are local changes or the branch has diverged, preserve them and integrate from a separate checkout based on the latest `origin/main`.

GitHub Pages serves `main:/docs` at https://frequentzs.jelliapps.com/. Edit the source in `dist/`, mirror changed app assets into `docs/`, and preserve `docs/CNAME`. Bump the offline cache version in both build folders when changing cached files. Run `node --test` and serve `docs/` for local browser verification.