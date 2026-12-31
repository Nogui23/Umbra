#!/usr/bin/env node
// A small server that answers like Jellyfin, for the Jellyfin tests when there is no real server (GitHub cannot
// reach one at home). One user (prueba / clave), two movies, a series with two episodes, a special and an episode
// that is not on disk, posters, and a real 10-second video (YUV4MPEG2, generated here) that VLC plays.
//
//   node tests/jellyfin/fake-server.mjs [port]      (8097 by default; listens on every interface: the Android
//                                                    emulator reaches it at http://10.0.2.2:port)
import { createServer } from 'node:http';

export const USER = 'prueba';
export const PASSWORD = 'clave';
const TOKEN = 'token-de-prueba';
const USER_ID = 'u1';

const MOVIES = [
    { Id: 'm1', Name: 'El faro', Genres: ['Drama'], Container: 'y4m', CommunityRating: 7.4, ProductionYear: 2019,
      Overview: 'Dos fareros en una isla.', RunTimeTicks: 10 * 10_000_000, ImageTags: { Primary: 'p1' }, BackdropImageTags: ['b1'],
      People: [{ Name: 'Directora Prueba', Type: 'Director' }, { Name: 'Actor Prueba', Type: 'Actor' }], DateCreated: '2024-03-01T10:00:00Z' },
    { Id: 'm2', Name: 'Sin póster', Genres: [], Container: 'y4m', ProductionYear: 2020, DateCreated: '2024-03-02T10:00:00Z' },
];
const SERIES = [
    { Id: 's1', Name: 'Serie de prueba', Genres: ['Comedia'], Overview: 'Una serie.', ImageTags: { Primary: 'p2' }, PremiereDate: '2021-05-04T00:00:00Z', DateCreated: '2024-03-03T10:00:00Z' },
];
const EPISODES = {
    s1: [
        { Id: 'e2', Name: 'Segundo', ParentIndexNumber: 1, IndexNumber: 2, Container: 'y4m', RunTimeTicks: 10 * 10_000_000 },
        { Id: 'e1', Name: 'Piloto', ParentIndexNumber: 1, IndexNumber: 1, Container: 'y4m', RunTimeTicks: 10 * 10_000_000, ImageTags: { Primary: 'p3' } },
        { Id: 'e0', Name: 'Especial de Navidad', ParentIndexNumber: 0, IndexNumber: 1, SeasonName: 'Especiales', Container: 'y4m' },
        { Id: 'e9', Name: 'Aún no emitido', ParentIndexNumber: 2, IndexNumber: 1, LocationType: 'Virtual' },
    ],
};

/** A 10-second 64×36 video at 25 fps: a bar that moves, so a frozen picture would show. */
function video() {
    const w = 64, h = 36, frames = 250;
    const header = Buffer.from(`YUV4MPEG2 W${w} H${h} F25:1 Ip A1:1 C420jpeg\n`);
    const ySize = w * h, cSize = (w / 2) * (h / 2);
    const parts = [header];
    for (let f = 0; f < frames; f++) {
        parts.push(Buffer.from('FRAME\n'));
        const y = Buffer.alloc(ySize, 40);
        const x0 = Math.floor((f / frames) * w);
        for (let row = 0; row < h; row++) for (let dx = 0; dx < 8; dx++) y[row * w + ((x0 + dx) % w)] = 230;
        parts.push(y, Buffer.alloc(cSize, 128), Buffer.alloc(cSize, 128));
    }
    return Buffer.concat(parts);
}
const VIDEO = video();

// 1×1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

function send(res, status, body, type = 'application/json') {
    const data = body === undefined ? Buffer.alloc(0) : Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
    res.writeHead(status, { 'Content-Type': type, 'Content-Length': data.length });
    res.end(data);
}

function authorised(req, url) {
    const header = String(req.headers['x-emby-token'] || '') + ' ' + String(req.headers.authorization || '');
    return header.includes(TOKEN) || url.searchParams.get('api_key') === TOKEN || url.searchParams.get('ApiKey') === TOKEN;
}

function sendVideo(req, res) {
    const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
    const type = 'video/x-raw-yuv';
    if (!range) {
        res.writeHead(200, { 'Content-Type': type, 'Content-Length': VIDEO.length, 'Accept-Ranges': 'bytes' });
        return res.end(req.method === 'HEAD' ? undefined : VIDEO);
    }
    const start = +range[1], end = Math.min(range[2] ? +range[2] : VIDEO.length - 1, VIDEO.length - 1);
    res.writeHead(206, { 'Content-Type': type, 'Content-Length': end - start + 1, 'Content-Range': `bytes ${start}-${end}/${VIDEO.length}`, 'Accept-Ranges': 'bytes' });
    res.end(req.method === 'HEAD' ? undefined : VIDEO.subarray(start, end + 1));
}

function readBody(req) {
    return new Promise(resolve => {
        const chunks = [];
        req.on('data', c => chunks.push(c));
        req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    });
}

export function start(port = 8097, host = '0.0.0.0') {
    const server = createServer(async (req, res) => {
        const url = new URL(req.url, 'http://localhost');
        const path = url.pathname;
        if (path.startsWith('/emby/')) return send(res, 404, { error: 'not emby' });

        if (req.method === 'POST' && path === '/Users/AuthenticateByName') {
            let body = {};
            try { body = JSON.parse(await readBody(req)); } catch { return send(res, 400, { error: 'json' }); }
            if (body.Username !== USER || body.Pw !== PASSWORD) return send(res, 401, undefined, 'text/plain');
            return send(res, 200, { AccessToken: TOKEN, User: { Id: USER_ID, Name: USER }, ServerId: 'prueba' });
        }
        if (/^\/Items\/[^/]+\/Images\//.test(path)) return send(res, 200, PNG, 'image/png');
        if (/^\/Videos\/[^/]+\/stream\./.test(path)) {
            if (!authorised(req, url)) return send(res, 401, undefined, 'text/plain');
            return sendVideo(req, res);
        }
        if (!authorised(req, url)) return send(res, 401, undefined, 'text/plain');

        if (req.method === 'POST' && path.startsWith('/Sessions/Playing')) { await readBody(req); return send(res, 204); }
        if (path === `/Users/${USER_ID}/Items`) {
            const type = url.searchParams.get('IncludeItemTypes');
            const items = type === 'Movie' ? MOVIES : type === 'Series' ? SERIES : [];
            return send(res, 200, { Items: items, TotalRecordCount: items.length });
        }
        const item = new RegExp(`^/Users/${USER_ID}/Items/([^/]+)$`).exec(path);
        if (item) {
            const found = MOVIES.concat(SERIES).find(i => i.Id === item[1]);
            return found ? send(res, 200, found) : send(res, 404, { error: 'no' });
        }
        const eps = /^\/Shows\/([^/]+)\/Episodes$/.exec(path);
        if (eps) {
            const items = EPISODES[eps[1]] || [];
            return send(res, 200, { Items: items, TotalRecordCount: items.length });
        }
        return send(res, 404, { error: 'no' });
    });
    return new Promise(resolve => server.listen(port, host, () => resolve(server)));
}

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/').replace(/^(?=[A-Za-z]:)/, '/')}`) {
    const port = +(process.argv[2] || 8097);
    start(port).then(() => console.log(`Jellyfin de prueba en http://localhost:${port} (usuario ${USER}, contraseña ${PASSWORD})`));
}
