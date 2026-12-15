const { test } = require('node:test');
const assert = require('node:assert/strict');
const { assertAllowedQuery, buildStreamArgs } = require('../src/bot/ytdlp');

test('allows youtube and soundcloud hosts', () => {
    assert.doesNotThrow(() => assertAllowedQuery('https://www.youtube.com/watch?v=dQw4w9WgXcQ'));
    assert.doesNotThrow(() => assertAllowedQuery('never gonna give you up'));
});

test('rejects arbitrary http hosts', () => {
    assert.throws(() => assertAllowedQuery('http://169.254.169.254/latest/meta-data'), /Host not allowed/);
    assert.throws(() => assertAllowedQuery('https://evil.example/track.mp3'), /Host not allowed/);
});

test('stream args only add a download section for a positive seek offset', () => {
    const url = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
    const plain = buildStreamArgs(url);

    assert.equal(plain.includes('--download-sections'), false);
    assert.equal(plain.at(-1), url);

    for (const offset of [0, -5, NaN, 'nope']) {
        assert.equal(buildStreamArgs(url, offset).includes('--download-sections'), false);
    }

    const seek = buildStreamArgs(url, 90.7);
    const index = seek.indexOf('--download-sections');
    assert.ok(index >= 0);
    assert.equal(seek[index + 1], '*90-inf');
    assert.equal(seek.at(-1), url);
});
