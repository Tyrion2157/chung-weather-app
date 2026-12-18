# What to wear

A home-screen web app for Charlotte: today's weather where she is, plus photos of outfits she wore on days with similar weather.

- `index.html`: Charlotte's app. Asks for the passcode once, uses her location, shows today and tomorrow.
- `upload.html`: Ben's page for adding photos. Reads each photo's date and GPS, looks up that day's weather (Open-Meteo), shrinks and encrypts the photo, and saves it to the GitHub repository.
- `common.js`: shared encryption, weather and matching code.
- Data lives in `data/meta.json` (salt and passcode check), `data/index.enc` (encrypted list of outfits with their weather) and `photos/*.enc` (encrypted photos). Without `data/meta.json` the app shows sample outfits.

## Putting it online (GitHub Pages, free)

1. Create a GitHub repository, for example `chung-weather-app`, and upload these files to it.
2. In the repository, open Settings, then Pages, set Source to "Deploy from a branch", branch `main`, folder `/ (root)`, and save. The site appears at `https://<your-username>.github.io/chung-weather-app/` within a minute or two.
3. Make a fine-grained token: GitHub Settings, Developer settings, Personal access tokens, Fine-grained tokens. Only this repository, Contents: Read and write.
4. Open `…/chung-weather-app/upload.html`, enter the repository, token and a passcode, and press Connect. The first connect sets the passcode for good.

A free GitHub account needs the repository to be public for Pages to work. That's fine here: every photo and the outfit list are encrypted with the passcode before upload, so the files in the repository are unreadable without it.

## On Charlotte's iPhone

1. Open the site in Safari.
2. Tap Share, then "Add to Home Screen".
3. Open it from the home screen, type the passcode once, and allow location.

## Getting photo locations

iPhone Safari strips the GPS location from photos picked in a web page, so uploading from the iPhone means typing the place (the page remembers the last one). Uploading from a Mac or PC keeps the location: export from Photos with "Include location information" ticked, or use the original files.

## Updating the code

`index.html` and `upload.html` import `common.js?v=N`. Bump N in both whenever `common.js` changes, or browsers may keep the old copy for up to 10 minutes.
