# TestFlight via GitHub Actions — setup

Push to `main` (or run manually) → a cloud Mac builds, signs, and uploads to
TestFlight. No local Mac needed after this one-time setup.

## What you create once

In the repo: **Settings → Secrets and variables → Actions → New repository secret**:

| Secret | What it is |
|---|---|
| `BUNDLE_ID` | Your app's bundle id (e.g. `com.you.iospublisher`) |
| `ASC_KEY_ID` | App Store Connect API key ID |
| `ASC_ISSUER_ID` | App Store Connect issuer ID |
| `ASC_KEY_CONTENT` | The `.p8` key file's contents, base64-encoded (`base64 -i AuthKey_XXXX.p8 \| pbcopy`) |
| `MATCH_GIT_URL` | A private git repo where `match` stores signing certs (e.g. `git@github.com:you/ios-certs.git`) |
| `MATCH_PASSWORD` | A passphrase you choose to encrypt the certs repo |

## Where the Apple pieces come from

- **App Store Connect API key**: appstoreconnect.apple.com → Users and Access →
  Integrations → App Store Connect API → Team Keys → +. You get Key ID, Issuer
  ID, and a downloadable `.p8` (download once — it isn't shown again).
- **match certs repo**: create a *separate* empty private repo (e.g.
  `ios-certs`) purely to hold the encrypted signing certificate. `match`
  manages it; you never touch it by hand.
- **Bundle ID**: register it in your developer account (Certificates,
  Identifiers & Profiles → Identifiers) and match the Xcode project.

## First run notes

- The first Action run creates the signing cert via `match` and uploads a
  TestFlight build. TestFlight sends you an email when it's processed.
- Install the **TestFlight** app on your phone, accept the invite, and the app
  updates over the air from then on.
- Builds take a few minutes (cloud Mac). Fine for remote/passive dev.

## The loop once this is live

Phone (Remote tab) → task repo → Mac bridge (or GitHub Actions) → push to main
→ this workflow → TestFlight → app updates on the phone. No Mac, no cable.
