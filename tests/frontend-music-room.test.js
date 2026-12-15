const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');

function read(file) {
    return fs.readFileSync(path.join(root, file), 'utf8');
}

test('music pages subscribe to their guild room through the shared hook', () => {
    for (const page of ['frontend/src/pages/MusicControl.jsx', 'frontend/src/pages/GuildDetail.jsx']) {
        const source = read(page);
        assert.match(source, /import \{ useMusicRoom \}/, `${page} must import the room hook`);
        assert.match(source, /useMusicRoom\(botId, guildId\)/, `${page} must join the guild music room`);
    }
});

test('the room subscription is reference counted and re-joined after a reconnect', () => {
    const source = read('frontend/src/utils/socket.js');

    assert.match(source, /musicRooms\.set\(/, 'joined rooms must be remembered');
    assert.match(source, /existing\.count \+= 1/, 'join must be reference counted');
    assert.match(source, /existing\.count -= 1/, 'leave must be reference counted');

    const connectHandler = source.slice(
        source.indexOf("socket.on('connect'"),
        source.indexOf("socket.on('disconnect'")
    );
    assert.match(
        connectHandler,
        /join:music/,
        'server-side rooms are lost on reconnect, so the connect handler must re-join them'
    );
});

test('joining a room makes sure the socket exists before emitting', () => {
    const source = read('frontend/src/utils/socket.js');
    assert.match(source, /const active = socket \|\| initSocket\(\)/);
});
