const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');

function read(file) {
    return fs.readFileSync(path.join(root, file), 'utf8');
}

// The floor comes from the locked production graph: @discordjs/voice requires
// Node >=22.12.0, while better-sqlite3 and @discordjs/opus require >=22.
const FLOOR = '22.12.0';
// What the README shows: the floor without the always-zero patch part.
const DISPLAY = FLOOR.split('.').slice(0, 2).join('.');

function parts(version) {
    return String(version).split('.').map(part => Number.parseInt(part, 10));
}

// A selector such as "22" (setup-node's latest 22.x, the Docker tag) or
// "22.12" must not resolve below the floor. A shorter selector means "latest
// of that line", so only the parts it names are compared.
function satisfiesFloor(selector, floor = FLOOR) {
    const selected = parts(selector);
    const required = parts(floor);
    for (let i = 0; i < required.length; i += 1) {
        if (selected[i] === undefined) return true;
        if (selected[i] !== required[i]) return selected[i] > required[i];
    }
    return true;
}

test('the manifest and lockfile declare the Node floor the dependencies require', () => {
    const pkg = JSON.parse(read('package.json'));
    const lock = JSON.parse(read('package-lock.json'));

    assert.equal(pkg.engines.node, `>=${FLOOR}`);
    assert.equal(lock.packages[''].engines.node, `>=${FLOOR}`);
});

test('every Dockerfile stage runs a Node image at or above the floor', () => {
    const images = [...read('Dockerfile').matchAll(/^FROM node:(\d+(?:\.\d+){0,2})/gm)].map(match => match[1]);

    assert.ok(images.length >= 2, 'expected a frontend and a runtime stage');
    for (const image of images) {
        assert.ok(satisfiesFloor(image), `Dockerfile stage uses node:${image}, below ${FLOOR}`);
    }
});

test('the README advertises the same Node floor', () => {
    const readme = read('README.md');

    assert.match(readme, new RegExp(`badge/node-${DISPLAY.replaceAll('.', '\\.')}%2B`));
    assert.match(readme, new RegExp(`Node\\.js ${DISPLAY.replaceAll('.', '\\.')}\\+`));
});

test('CI runs Node at or above the floor', () => {
    const versions = [...read('.github/workflows/ci.yml').matchAll(/node-version:\s*(\S+)/g)].map(match => match[1]);

    assert.ok(versions.length >= 2, 'expected a backend and a frontend job');
    for (const version of versions) {
        assert.ok(satisfiesFloor(version), `CI node-version ${version} is below ${FLOOR}`);
    }
});

test('satisfiesFloor rejects selectors below the floor', () => {
    assert.equal(satisfiesFloor('22'), true);
    assert.equal(satisfiesFloor('22.12'), true);
    assert.equal(satisfiesFloor('22.12.0'), true);
    assert.equal(satisfiesFloor('22.11'), false);
    assert.equal(satisfiesFloor('20'), false);
    assert.equal(satisfiesFloor('18.20.8'), false);
});
