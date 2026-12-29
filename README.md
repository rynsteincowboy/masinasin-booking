# Masinasin Community Center bookings

Members book virtual golf or the gymnasium by the hour, from a phone or computer.

## How it works

- Only members can book, and only administrators can add members. A new member gets an emailed link to choose a password. Their email address is their username.
- Administrators can make other people administrators, either when adding them or later.
- Any booking can repeat every week, for up to a year. If some dates are taken, the member can book the rest.
- Both spaces are open 24/7, one booking per hour, with no limit on how much or how far ahead people book.
- Anyone can see which hours are open or booked. Only signed-in members see who has each hour. Instructions for a space are shown to people with a booking.
- Members can cancel up to 2 hours ahead. Administrators can change that, and can cancel at any time.
- Notices show above the schedule for everyone, unless marked members only. They can come down by themselves after a chosen date.
- Emails: confirmation, cancellation, and a reminder 24 hours ahead.
- Administrators manage members, book for guests, block off time, post notices, set instructions and rules, and download bookings.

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
| `SMTP_USER` | The email account that sends the messages, such as a Gmail address |
| `SMTP_PASSWORD` | That account's password. For Gmail and Yahoo this must be an "app password" |
| `CONTACT` | Optional. Who members can write to for help, such as `Pat <pat@example.com>`. Shown at the bottom of every email. Emails never come from this address |
| `SMTP_HOST` | Optional. The email service's server. Found automatically for Gmail and Yahoo addresses |
| `MAIL_FROM` | The sender, such as `Masinasin Community Center <bookings@example.com>`. Optional when `SMTP_USER` is an email address |
| `BASE_URL` | The site's public address, with https://. On Fly.io it is only needed with your own web address |
| `DATA_DIR` | Where the database is kept (`/data` in the container) |

In production the site shows an "Almost ready" page that names any required setting still missing.

## Put it online with Fly.io

    fly launch --copy-config --no-deploy
    fly volumes create data --size 1 --region sjc
    fly secrets set ADMIN_EMAILS=... SMTP_USER=... SMTP_PASSWORD=...
    fly deploy --ha=false

To use your own web address, add a certificate for it on the app's Certificates page, add the DNS records it shows, and set the `BASE_URL` secret last, once the address works. Other addresses then redirect to it.

Never run more than one machine.
Fly.io takes a daily snapshot of the disk. The Usage page shows hours by member and by month, and has a spreadsheet download of all bookings.

To hand over the bill, move the app to an organization with the new owner's card: `fly apps move masinasin-booking --org <name>`.

## Demo on GitHub Pages

GitHub Pages can't run the real booking server, so `docs/` holds a demo: the same screens with sample data that stays in each visitor's browser.
In the repository's Settings, open Pages, choose "Deploy from a branch", then `main` and `/docs`.
After changing anything in `public/`, `demo/` or `src/time.js`, run `npm run demo` and commit `docs/`.
