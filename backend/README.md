# URL Shortener

Small app used as a vehicle for learning infrastructure.

## Components
- API (`src/server.js`): `POST /shorten`, `GET /:code`, `GET /stats/:code`, `GET /health`
- Worker (`src/worker.js`): reads click events from a Redis list and updates Postgres
- Postgres: stores links. Redis: caches redirects and queues click events.

## Run locally
1. Have Postgres and Redis running.
2. Create the database and table:
   createdb shortener && psql shortener -f schema.sql
3. Install and start:
   npm install
   npm start          # terminal 1
   npm run worker     # terminal 2

## Try it
curl -X POST localhost:3000/shorten -H 'Content-Type: application/json' -d '{"url":"https://example.com"}'
curl -i localhost:3000/<code>
curl localhost:3000/stats/<code>
