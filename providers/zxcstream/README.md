# ZXCStream provider

Catalog: zxcstream.com's own keyless `/database/*` TMDB proxy
(trending / discover / details / season / search/multi).

Playback: the site's embedded player backend (vidstuck.cc "Main
Server", zxcstream.cc "Backup I"). Streams are resolved with the
player's own handshake:

1. `POST /backend/merryxmas` with obfuscated parameter keys and an
   AES-encrypted `stfu` payload (`{id, media_type, path}`) -> `{ts, token, sessionId}`
2. `GET /backend/servers/<group>` (orion, atlas, daedalus, andromeda,
   ursa, milkyway, aquarius) with the handshake params -> encrypted
   `links[]` (v3_ IV-prefixed AES-256-CBC, or OpenSSL passphrase blobs)

AES/MD5 are implemented in pure TypeScript in `crypto.ts` (the Vega
sandbox exposes no Node crypto).

If every ZXCStream group fails, the shared fallback fleet (Cyneva API
+ NFlixTV lanes) covers playback, probe-filtered like the other
providers in this repo.
