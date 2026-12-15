# Route Together

A plain HTML/CSS/JavaScript route visualiser. Each destination has a tab; all
cars' routes appear on the same Google map in different colours. Pickups are
ordered stops on a driver's route, not separate passenger routes. There are no
rankings, recommendations, accounts or database.

## Run

Install Node.js (no npm dependencies are needed), then run from this directory:

```powershell
npm start
```

Open <http://127.0.0.1:8080>. The included server only serves static files on your
computer; there is no application backend. Alternatively, host the frontend
files on any static HTTP(S) host. Opening `index.html` directly through `file:`
is not supported because the app uses JavaScript modules.

## Google setup

1. Create a Google Cloud project and enable billing.
2. Enable **Maps JavaScript API** and **Routes API**.
3. Create a **browser API key** with Website / HTTP referrer restrictions.
   Allow `http://127.0.0.1:8080/*` for local use and your exact deployed website
   when hosting. Restrict the key to the APIs above.
4. Paste the key into the app. It stays in tab memory and is never saved by the
   app. Reload to switch keys after Google Maps has loaded.

The browser key is visible to people using the app by design; website and API
restrictions are essential. Do not use an unrestricted server key, commit a key,
or paste it into chat. Configure low API quotas and billing alerts; alerts do
not impose spending caps.

The app uses Google's supported client-side
[Routes library](https://developers.google.com/maps/documentation/javascript/routes/start),
not direct REST requests or the legacy Directions service. No server token is
needed. `DEMO_MAP_ID` is Google's demonstration map ID for advanced markers;
you may replace it with your own JavaScript map ID for deployment.

## Use

- Enter a name and starting address for each car.
- Add pickup addresses in the intended order (up to Google's 25-stop limit).
- Enter a label and address for each shortlisted destination.
- Optionally include current traffic. This uses Google's higher-priced routing
  tier. Requests with more than 10 pickups also trigger higher-tier pricing.
- Select **Show routes**, then switch destination tabs.
- Use full addresses, coordinates, or place names with a city. This version
  deliberately has no Places autocomplete dependency.
- Coloured numbered markers identify starting cars; `P` marks pickups and `D`
  the destination. Overlapping routes are intentionally left as drawn.

Only the selected destination's routes are requested. Revisiting a tab reuses
its results in memory until inputs change or **Show routes** is selected again.
Each car is a separate request. Failed routes are explicitly shown alongside
successful ones; no fake routes or estimated straight lines are substituted.
Travel times do not include pickup waiting time and may differ from navigation
later. Each newly loaded tab uses the time of its request for current traffic.

Google Maps navigation links may recalculate the route. They support up to
three pickup waypoints in mobile browsers and nine elsewhere; the app warns
when your trip exceeds the mobile limit.

## Privacy and storage

There are no analytics. Loading Google Maps contacts Google. Routing sends the
entered origin, pickups and selected destination to Google.

Nothing is saved automatically. **Save on this device** explicitly saves the
trip inputs (including addresses) to browser localStorage. The app does not
save keys, returned routes or coordinates. **Delete saved trip** removes that
stored trip without clearing the form. Avoid saving on shared devices.

## Checks

```powershell
npm test
node --check app.js
node --check serve.js
```

Live Google integration requires your own enabled, restricted API key. See
[Google pricing](https://developers.google.com/maps/billing-and-pricing/pricing)
for current free allowances and charges. Local hosting itself has no service
fee.
