const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { assertAllowedQuery, stream } = require('../src/bot/ytdlp');

const URL = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';

// A fake yt-dlp executable records the argv it received, so stream() can be
// tested without spawning a real download.
async function recordStreamArgs(startSeconds) {
    const dir = mkdtempSync(join(tmpdir(), 'dmp-ytdlp-'));
    const log = join(dir, 'args.log');
    const executable = join(dir, 'yt-dlp');
    writeFileSync(executable, '#!/bin/sh\nprintf "%s\\n" "$@" > "$YTDLP_ARGS_LOG"\n');
    chmodSync(executable, 0o755);

    const previousBin = process.env.YTDLP_PATH;
    const previousLog = process.env.YTDLP_ARGS_LOG;
    process.env.YTDLP_PATH = executable;
    process.env.YTDLP_ARGS_LOG = log;
    try {
        const child = stream(URL, startSeconds);
        await once(child, 'close');
        return readFileSync(log, 'utf8').trim().split('\n');
    } finally {
        if (previousBin === undefined) delete process.env.YTDLP_PATH;
        else process.env.YTDLP_PATH = previousBin;
        if (previousLog === undefined) delete process.env.YTDLP_ARGS_LOG;
        else process.env.YTDLP_ARGS_LOG = previousLog;
        rmSync(dir, { recursive: true, force: true });
    }
}

test('allows youtube and soundcloud hosts', () => {
    assert.doesNotThrow(() => assertAllowedQuery('https://www.youtube.com/watch?v=dQw4w9WgXcQ'));
    assert.doesNotThrow(() => assertAllowedQuery('never gonna give you up'));
});

test('rejects arbitrary http hosts', () => {
    assert.throws(() => assertAllowedQuery('http://169.254.169.254/latest/meta-data/'), /Host not allowed/);
    assert.throws(() => assertAllowedQuery('https://evil.example/track.mp3'), /Host not allowed/);
});

test('streams from the start without seek options', async () => {
    const args = await recordStreamArgs();
    assert.equal(args.includes('--download-sections'), false);
    assert.equal(args.includes('--downloader'), false);
    assert.deepEqual(args.slice(-2), ['--', URL]);
});

test('streams from an offset through ffmpeg sections', async () => {
    const args = await recordStreamArgs(90.7);
    const section = args.indexOf('--download-sections');
    assert.notEqual(section, -1);
    assert.equal(args[section + 1], '*90-inf');
    assert.equal(args[args.indexOf('--downloader') + 1], 'ffmpeg');
});

test('ignores a negative, non-numeric, or non-finite offset', async () => {
    for (const value of [-5, 'nope', NaN, Infinity]) {
        const args = await recordStreamArgs(value);
        assert.equal(args.includes('--download-sections'), false, `unexpected seek for ${String(value)}`);
    }
});
