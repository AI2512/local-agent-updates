// markdown.test.js — the parser of the conversation.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMarkdown, parseInline } from '../src/ui/markdown.js';

function firstText(block) {
  return block.children.map((node) => node.text).join('');
}

test('a paragraph of plain text', () => {
  const blocks = parseMarkdown('Hello world');
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].type, 'paragraph');
  assert.equal(firstText(blocks[0]), 'Hello world');
});

test('consecutive lines stay one paragraph with their breaks', () => {
  const blocks = parseMarkdown('one\ntwo');
  assert.equal(blocks.length, 1);
  assert.equal(firstText(blocks[0]), 'one\ntwo');
});

test('headings of every level', () => {
  const blocks = parseMarkdown('## Title\n\n### Small');
  assert.equal(blocks[0].type, 'heading');
  assert.equal(blocks[0].level, 2);
  assert.equal(firstText(blocks[0]), 'Title');
  assert.equal(blocks[1].level, 3);
});

test('bold and inline code', () => {
  const blocks = parseMarkdown('Use **bold** and `code` here');
  const nodes = blocks[0].children;
  assert.deepEqual(nodes.map((n) => n.type), ['text', 'strong', 'text', 'code', 'text']);
  assert.equal(nodes[1].children[0].text, 'bold');
  assert.equal(nodes[3].text, 'code');
});

test('a link keeps its text and its address', () => {
  const blocks = parseMarkdown('See [the docs](https://example.com/a_b) now');
  const link = blocks[0].children.find((n) => n.type === 'link');
  assert.equal(link.text, 'the docs');
  assert.equal(link.href, 'https://example.com/a_b');
});

test('a fenced code block with a language', () => {
  const blocks = parseMarkdown('Before\n\n```js\nconst x = 1;\n```\n\nAfter');
  assert.equal(blocks.length, 3);
  assert.equal(blocks[1].type, 'code');
  assert.equal(blocks[1].lang, 'js');
  assert.equal(blocks[1].text, 'const x = 1;');
  assert.equal(blocks[1].closed, true);
});

test('an unclosed code block while text is arriving', () => {
  const blocks = parseMarkdown('Before\n\n```js\nconst x = 1');
  assert.equal(blocks.length, 2);
  assert.equal(blocks[1].type, 'code');
  assert.equal(blocks[1].lang, 'js');
  assert.equal(blocks[1].text, 'const x = 1');
  assert.equal(blocks[1].closed, false);
});

test('an unclosed fence that has no body yet', () => {
  const blocks = parseMarkdown('```');
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].type, 'code');
  assert.equal(blocks[0].text, '');
  assert.equal(blocks[0].closed, false);
});

test('a closed fence grows line by line while streaming', () => {
  const one = parseMarkdown('```\na');
  const two = parseMarkdown('```\na\nb');
  const three = parseMarkdown('```\na\nb\n```');
  assert.equal(one[0].text, 'a');
  assert.equal(one[0].closed, false);
  assert.equal(two[0].text, 'a\nb');
  assert.equal(two[0].closed, false);
  assert.equal(three[0].text, 'a\nb');
  assert.equal(three[0].closed, true);
});

test('HTML in the text is plain text, never markup', () => {
  const blocks = parseMarkdown('<b>hi</b> & <em onclick="x()">there</em>');
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].type, 'paragraph');
  assert.equal(blocks[0].children.length, 1);
  assert.equal(blocks[0].children[0].type, 'text');
  assert.equal(blocks[0].children[0].text, '<b>hi</b> & <em onclick="x()">there</em>');
});

test('a simple table', () => {
  const blocks = parseMarkdown('| Name | Size |\n| --- | --- |\n| app.js | 12 |\n| diff.js | 8 |');
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].type, 'table');
  assert.equal(blocks[0].header.length, 2);
  assert.equal(firstText({ children: blocks[0].header[0] }), 'Name');
  assert.equal(blocks[0].rows.length, 2);
  assert.equal(firstText({ children: blocks[0].rows[1][1] }), '8');
});

test('an unordered list', () => {
  const blocks = parseMarkdown('- one\n- two\n- three');
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].type, 'list');
  assert.equal(blocks[0].ordered, false);
  assert.equal(blocks[0].items.length, 3);
  assert.equal(firstText(blocks[0].items[0]), 'one');
  assert.equal(blocks[0].items[2].blocks.length, 0);
});

test('an ordered list', () => {
  const blocks = parseMarkdown('1. first\n2. second');
  assert.equal(blocks[0].type, 'list');
  assert.equal(blocks[0].ordered, true);
  assert.equal(blocks[0].items.length, 2);
});

test('nested lists to any depth', () => {
  const blocks = parseMarkdown('- a\n  - b\n    - c\n- d');
  assert.equal(blocks.length, 1);
  const list = blocks[0];
  assert.equal(list.items.length, 2);
  assert.equal(firstText(list.items[0]), 'a');
  const inner = list.items[0].blocks;
  assert.equal(inner.length, 1);
  assert.equal(inner[0].type, 'list');
  assert.equal(firstText(inner[0].items[0]), 'b');
  const deeper = inner[0].items[0].blocks;
  assert.equal(deeper.length, 1);
  assert.equal(deeper[0].type, 'list');
  assert.equal(firstText(deeper[0].items[0]), 'c');
  assert.equal(firstText(list.items[1]), 'd');
});

test('a nested list under an ordered item', () => {
  const blocks = parseMarkdown('1. step\n   - detail\n2. next');
  const list = blocks[0];
  assert.equal(list.ordered, true);
  assert.equal(list.items.length, 2);
  assert.equal(list.items[0].blocks.length, 1);
  assert.equal(list.items[0].blocks[0].type, 'list');
  assert.equal(firstText(list.items[0].blocks[0].items[0]), 'detail');
});

test('an item with text and a nested list', () => {
  const blocks = parseMarkdown('- Read the files\n  - app.js\n  - diff.js\n- Write the tests');
  const list = blocks[0];
  assert.equal(list.items.length, 2);
  assert.equal(firstText(list.items[0]), 'Read the files');
  assert.equal(list.items[0].blocks.length, 1);
  assert.equal(list.items[0].blocks[0].items.length, 2);
});

test('two lists separated by a paragraph stay apart', () => {
  const blocks = parseMarkdown('- a\n- b\n\nText\n\n- c');
  assert.equal(blocks.length, 3);
  assert.equal(blocks[0].type, 'list');
  assert.equal(blocks[0].items.length, 2);
  assert.equal(blocks[1].type, 'paragraph');
  assert.equal(blocks[2].type, 'list');
  assert.equal(blocks[2].items.length, 1);
});

test('empty and null text', () => {
  assert.deepEqual(parseMarkdown(''), []);
  assert.deepEqual(parseMarkdown(null), []);
  assert.deepEqual(parseMarkdown(undefined), []);
});

test('parseInline handles an unclosed backtick as text', () => {
  const nodes = parseInline('a `b');
  assert.equal(nodes.length, 1);
  assert.equal(nodes[0].text, 'a `b');
});