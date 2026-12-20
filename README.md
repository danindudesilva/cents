# Cents

An offline-first Android expense tracker for Sri Lankan rupees, with a small sync API. In development.

- `backend/`: Spring Boot (Java 21) and Postgres (added in T02)
- `mobile/`: Expo / React Native app (added in T13)
- `docs/`: [specification](docs/spec/SPEC.md), [decisions](docs/adr/) and [build journal](docs/journal.md)

## Local setup

You need Docker, JDK 21, Node.js, `jq` and the GitHub CLI.

```sh
cp .env.example .env    # set a password, and another port if 5432 is taken
docker compose up -d
docker compose ps       # postgres should be "healthy"
```

`docker compose down` stops the database and keeps its data. Adding `-v` deletes the data.

See [CONTRIBUTING.md](CONTRIBUTING.md) for the workflow.
