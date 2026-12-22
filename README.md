# Dr. Rajeev Sharma Clinic Website

Responsive English-language clinic website with an Express backend and PostgreSQL storage.

## Run locally
1. Install Node.js 20 or newer and PostgreSQL.
2. Run `npm install`.
3. Set the environment variables below.
4. Run `npm start`.
5. Open `http://localhost:10000`.

## Deploy on Render
Create a **Web Service** from this GitHub repository.

- Runtime: Node
- Build Command: `npm install`
- Start Command: `npm start`

Create a Render PostgreSQL database, then add these environment variables to the Web Service:

| Key | Value |
| --- | --- |
| `DATABASE_URL` | Internal Database URL copied from your Render PostgreSQL database |
| `ADMIN_PASSWORD` | A strong password that you create for the clinic admin panel |
| `SESSION_SECRET` | A long random secret string that you create |
| `NODE_ENV` | `production` |

Do not share the admin password or session secret. After adding the variables, deploy the service. The app creates its database tables automatically at startup.

## Features
- General health services and fever/common illness information
- Online appointment requests and patient enquiries stored in PostgreSQL
- Medicine-name lookup through the US National Library of Medicine RxTerms service; this is not prescribing advice
- Public clinic gallery with admin image uploads stored in PostgreSQL
- Patient reviews with admin approval
- Admin dashboard for appointments, enquiries, reviews and gallery uploads
- Responsive layout and WhatsApp contact link

## Notes
- Appointment requests are requests only; clinic staff must confirm them.
- Clinic hours and qualifications are intentionally not claimed; add verified details before publishing.
- Gallery images are stored in the database (5 MB maximum per image). For a large gallery, use object storage.
- Configure a strong `ADMIN_PASSWORD` and `SESSION_SECRET` before deploying publicly.
