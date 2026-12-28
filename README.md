# Masinasin Community Center bookings

Members book virtual golf or the gymnasium by the hour, from a phone or computer.

## How it works

- Only members can book, and only administrators can add members. A new member gets an emailed link to choose a password. Their email address is their username.
- Any booking can repeat every week, for up to a year. If some dates are taken, the member can book the rest.
- Both spaces are open 24/7, one booking per hour, with no limit on how much or how far ahead people book.
- Signed-in members see who has each hour. Instructions for a space are shown to people with a booking.
- Members can cancel up to 2 hours ahead. Administrators can change that, and can cancel at any time.
- Emails: confirmation, cancellation, and a reminder 24 hours ahead.
- Administrators manage members, book for guests, block off time, set instructions and rules, and download bookings.

Bookings are stored as local clock time. The `America/Edmonton` time zone is used to know what time it is now.

## Try it on your own computer

Needs Node.js 22.13 or newer.

    npm install
    ADMIN_EMAILS=you@example.com npm start

Open http://localhost:3000. Emails are printed in the terminal instead of being sent.
Run the tests with `npm test`.

## Settings

| Name | What it is |
| --- | --- |
| `ADMIN_EMAILS` | The administrators' emails, separated by commas. They are added and emailed an invitation when the site starts. |
| `BASE_URL` | The site's public address, with https:// |
| `SMTP_URL` | Email service login, such as `smtps://user:password@smtp.example.com:465` |
| `MAIL_FROM` | The sender, such as `Masinasin Community Center <bookings@example.com>` |
| `DATA_DIR` | Where the database is kept (`/data` in the container) |

All but `DATA_DIR` are required in production; the app won't start without them.

## Put it online with Fly.io

    fly launch --copy-config --no-deploy
    fly volumes create data --size 1 --region ord
    fly secrets set ADMIN_EMAILS=... SMTP_URL=... MAIL_FROM=...
    fly deploy --ha=false

If the app name or web address changes, update `BASE_URL` in `fly.toml`. Never run more than one machine.
Fly.io takes a daily snapshot of the disk. The Usage page also has a spreadsheet download of all bookings.

To hand over the bill, move the app to an organization with the new owner's card: `fly apps move masinasin-booking --org <name>`.

## Demo on GitHub Pages

GitHub Pages can't run the real booking server, so `docs/` holds a demo: the same screens with sample data that stays in each visitor's browser.
In the repository's Settings, open Pages, choose "Deploy from a branch", then `main` and `/docs`.
After changing anything in `public/`, `demo/` or `src/time.js`, run `npm run demo` and commit `docs/`.
