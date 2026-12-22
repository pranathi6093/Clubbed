# Clubbed

A campus club management platform for RV University. Students browse clubs, events and announcements in one place, club presidents request venues, and an admin approves or denies those requests.

Built as a team project for an agile software development course.

**Live demo:** https://clubbed.onrender.com

The demo runs on a free plan, so the first load can take about a minute. To try venue booking, use **President Login** with username `chiptech_prez`, password `password123` and club **Chiptech**.

![Clubbed home page](docs/images/home.png)

## Features

- **Three separate logins** for students, club presidents and admins, using bcrypt password hashing and signed login tokens (JWT)
- **Venue booking**: pick a date, one of four venues and an hourly slot between 9 AM and 6 PM
- **Approval workflow**: a president's request stays pending until an admin approves or denies it, while an admin's own booking is confirmed straight away
- **Conflict checks**: a slot that is pending or booked can't be requested again, and a denied slot opens up again
- **Club dashboards** with sections for the team, events, media, achievements and more. Presidents get edit controls for their own club only, and admins for every club
- **Events and announcements pages** for campus activities, volunteer calls and club recruitment

| Choosing a slot (president) | Approving requests (admin) |
| --- | --- |
| ![Hourly slots shown as available, booked or pending](docs/images/venue-slots.png) | ![Pending booking requests with approve and deny buttons](docs/images/booking-approvals.png) |

![Club dashboard with edit controls](docs/images/club-dashboard.png)

*Screenshots use demo accounts and demo bookings.*

## User roles

| | Student | President | Admin |
| --- | :---: | :---: | :---: |
| Browse clubs, events and announcements | Yes | Yes | Yes |
| Edit club dashboard sections | No | Own club | Any club |
| Book a venue | No | Needs approval | Confirmed directly |
| Approve or deny requests | No | No | Yes |

Clubs, events and announcements can also be viewed without logging in.

## Tech stack

- **Backend:** Node.js, Express 5, MongoDB with Mongoose, bcrypt, JSON Web Tokens
- **Frontend:** HTML, CSS and JavaScript, with Tailwind CSS, Alpine.js and Vanta.js loaded from CDNs
- **Tooling:** Docker, Docker Compose, GitHub Actions

## Running it locally

You need Node.js 20.19 or newer and MongoDB running on your machine.

```bash
git clone https://github.com/pranathi6093/clubbed.git
cd clubbed
npm install
cp .env.example .env
```

Set these values in `.env`:

```
MONGODB_URI=mongodb://127.0.0.1:27017/clubbed
PORT=3000
JWT_SECRET=replace-with-long-random-text
```

`JWT_SECRET` signs the login tokens. If you leave it out, the app still runs, but everyone has to log in again when the server restarts.

Then start the server and open http://localhost:3000:

```bash
npm start
```

Or run the app and MongoDB together with Docker:

```bash
docker compose up --build
```

### Demo accounts

These are created on first start. On your own machine, the password for all three is `password123`, unless you set `ADMIN_PASSWORD`. A hosted copy never gives the admin that password.

| Role | Username | Other fields |
| --- | --- | --- |
| Admin | `superadmin` | |
| President | `chiptech_prez` | Club: Chiptech |
| Student | `testuser` | Course: BTech, Year: 2 |

## Hosting it

`render.yaml` sets the app up as a free web service on [Render](https://render.com), with a free [MongoDB Atlas](https://www.mongodb.com/atlas) database.

1. Create a free Atlas cluster and database user, and allow network access from anywhere (`0.0.0.0/0`) or from the outbound IP ranges Render lists for the service.
2. In Render, choose **New > Blueprint**, connect this repository and paste the Atlas connection string as `MONGODB_URI`.

Render generates `JWT_SECRET` and `ADMIN_PASSWORD`. Both are listed under **Environment** in the Render dashboard.

## How login works

1. A user logs in with their username and password. The server compares the password with the bcrypt hash in MongoDB.
2. If it matches, the server returns a token that contains the user's ID, is signed with a secret only the server knows, and expires after a day.
3. The browser sends that token with every request to a protected route.
4. The server checks the signature, loads the user from MongoDB and checks their role. An edited or expired token gets a 401 error, and the wrong role gets a 403.

## API

Every route needs a login token in the `Authorization: Bearer <token>` header, except signup, the three logins and the health check.

| Method | Endpoint | Purpose |
| --- | --- | --- |
| POST | `/api/user/signup` | Create a student account |
| POST | `/api/user/login` | Student login |
| POST | `/api/president/login` | President login |
| POST | `/api/admin/login` | Admin login |
| POST | `/api/admin/signup` | Create an admin or president account (admin) |
| POST | `/api/bookings` | Request or confirm a booking (president, admin) |
| GET | `/api/bookings/slots` | Taken slots for a venue and date (president, admin) |
| GET | `/api/bookings/pending` | Pending requests (admin) |
| PUT | `/api/bookings/:id/status` | Approve or reject a request (admin) |
| PUT | `/api/clubs/:clubName/content` | Update a club dashboard section (president, admin) |
| GET | `/api/health` | Health check |

## Tests

```bash
python test_app.py      # checks project files and server.js source, no server needed
node test-signup.js     # signs up and logs in against a running local server
```

`test-signup.js` creates a fixed username, so it passes once per database.

## Limitations

This is a course project and isn't ready for production.

- The demo student and president logins are public, so anyone can request bookings with them.
- Login tokens are kept in the browser's local storage, and logging out removes the token there but doesn't cancel it on the server.
- Events, announcements and club details are written into the pages. Dashboard edits are saved to MongoDB but aren't loaded back after a refresh.
- Booking conflicts are checked in code, without a unique database index, so two requests at the same instant could both succeed.

## Next steps

- Load clubs, events and announcements from MongoDB
- Add a unique index for active bookings
- Replace the source checks with API tests
