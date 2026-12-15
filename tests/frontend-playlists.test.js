const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');

function read(file) {
    return fs.readFileSync(path.join(root, file), 'utf8');
}

test('the Playlists page no longer renders fabricated playlists', () => {
    const source = read('frontend/src/pages/Playlists.jsx');

    assert.doesNotMatch(source, /My Favorites|Chill Vibes|Party Mix/);
    assert.doesNotMatch(source, /totalDuration:\s*'1h 32m'/);
    assert.doesNotMatch(source, /id:\s*Date\.now\(\)/);
});

test('the shared api module exposes the playlist helpers', () => {
    const source = read('frontend/src/utils/api.js');

    for (const helper of [
        'listPlaylists',
        'createPlaylist',
        'getPlaylist',
        'deletePlaylist',
        'addPlaylistTrack',
        'removePlaylistTrack'
    ]) {
        assert.match(
            source,
            new RegExp(`export const ${helper}\\b`),
            `frontend/src/utils/api.js must export ${helper}`
        );
    }
});

test('the Playlists page loads, creates and deletes through the playlist API', () => {
    const source = read('frontend/src/pages/Playlists.jsx');

    assert.match(source, /import\s*\{[^}]*listPlaylists[^}]*\}\s*from\s*['"]\.\.\/utils\/api/);
    assert.match(source, /useEffect\(/);
    assert.match(source, /await listPlaylists\(\)/);
    assert.match(source, /await createPlaylist\(/);
    assert.match(source, /await deletePlaylist\(/);
});

test('a user without playlists sees the empty state', () => {
    const source = read('frontend/src/pages/Playlists.jsx');

    assert.match(source, /No playlists yet/);
    assert.match(source, /Create your first playlist/);
    assert.match(source, /isLoading/);
});

test('the Play action enqueues a playlist through the music command API', () => {
    const source = read('frontend/src/pages/Playlists.jsx');

    assert.match(source, /useMusicStore/);
    assert.match(source, /await getPlaylist\(/);
    assert.match(source, /addToQueue\(/);
});
