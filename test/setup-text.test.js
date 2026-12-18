// setup-text.test.js — the words of "Set up Qwen" in every state.
import test from 'node:test';
import assert from 'node:assert/strict';
import { barText, choiceSum, gb, jobText, pcText, progressText, sizeText, stepsOf } from '../src/ui/setup-text.js';

const GB = 1024 ** 3;
const job = (patch = {}) => ({ plan: { model: 'original' }, stage: 'files', state: 'running', phase: 'downloading', done: 12.4e9, total: 36.3e9, speed: 3.1e6, left: 7700, reason: null, ...patch });

test('sizes: what is left, or that it is here', () => {
  assert.equal(gb(35430220256), '35.4 GB');
  assert.equal(gb(147e9), '147 GB');
  assert.equal(sizeText({ size: 10e9, missing: 10e9 }), '10.0 GB');
  assert.equal(sizeText({ size: 10e9, missing: 4e9 }), '4.0 GB left');
  assert.equal(sizeText({ size: 10e9, missing: 0 }), 'On this PC');
});

test('the PC in one sentence', () => {
  assert.equal(pcText({ card: 'NVIDIA GeForce RTX 5060 Laptop GPU', cardMemoryMb: 8151, ram: 31.4 * GB }), 'This PC has an NVIDIA GeForce RTX 5060 Laptop GPU with 8 GB and 31 GB of RAM.');
  assert.equal(pcText({ card: null, cardMemoryMb: null, ram: 16 * GB }), 'This PC has 16 GB of RAM.');
});

test('the sum follows the choice', () => {
  const info = { free: 147e9, models: [{ id: 'a', missing: 35.4e9 }, { id: 'b', missing: 0 }], vision: { missing: 0.9e9 }, runtime: { missing: 0.7e9 } };
  assert.equal(choiceSum(info, { model: 'a', vision: true }), '37.0 GB to download, 147 GB free');
  assert.equal(choiceSum(info, { model: 'b', vision: false }), '0.7 GB to download, 147 GB free');
  assert.equal(choiceSum({ ...info, runtime: { missing: 0 } }, { model: 'b', vision: false }), 'Everything is already on this PC.');
});

test('the progress says how much, how fast and what it waits for', () => {
  assert.deepEqual(progressText(job()), { left: '12.4 GB of 36.3 GB', right: '3.1 MB/s, about 2 h 8 min left' });
  assert.equal(progressText(job({ phase: 'waiting' })).right, 'No connection, trying again');
  assert.equal(progressText(job({ phase: 'checking', checked: 0.5 })).right, 'Checking the file, 50%');
  assert.equal(progressText(job({ speed: null })).right, 'Connecting');
  assert.equal(progressText(job({ state: 'paused' })).right, 'Paused');
});

test('every state has a title and one ink button at most', () => {
  const states = [job(), job({ stage: 'start' }), job({ stage: 'test' }), job({ state: 'paused' }), job({ stage: 'switch', state: 'waiting' }), job({ stage: 'done', state: 'done' }), job({ state: 'failed', reason: 'The disk is full.' })];
  for (const s of states) {
    const text = jobText(s, 'Qwen4 Original');
    assert.ok(text.title.length > 0);
    assert.ok(text.buttons.filter((b) => b.primary).length <= 1);
    assert.ok(text.buttons.length >= 1, 'there is always a way on');
  }
  assert.equal(jobText(states[6], 'x').notice, 'The disk is full.');
});

test('the steps follow the job; an unfinished switch waits after the download', () => {
  assert.deepEqual(stepsOf(job({ stage: 'connect' })).map((s) => s.state), ['done', 'done', 'active', 'open', 'open']);
  assert.deepEqual(stepsOf(job({ stage: 'switch', state: 'waiting' })).map((s) => s.state), ['done', 'open', 'open', 'open', 'open']);
  assert.ok(stepsOf(job({ stage: 'done' })).every((s) => s.state === 'done'));
});

test('the top bar leads back to the page', () => {
  assert.equal(barText(job(), true).button, 'Downloading Qwen4, 34%');
  assert.equal(barText(null, true).button, 'Set up Qwen');
  assert.equal(barText(null, false), null);
});
