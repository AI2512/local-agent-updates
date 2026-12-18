// tool-label.js — the compact line of a tool call, and the argument parsing
// the conversation store needs. "Read src/app.js", "Searched for login",
// "Ran node --test, 14 passed".

function pathOf(args) {
  return typeof args.path === 'string' && args.path !== '' ? args.path : null;
}

// "example.com/login", without what comes after it.
export function shortAddress(url) {
  try {
    const u = new URL(url);
    return `${u.host.replace(/^www\./, '')}${u.pathname === '/' ? '' : u.pathname}`;
  } catch {
    return String(url);
  }
}

// The page a web step ended on, from its answer.
export function pageAddress(output) {
  const match = /^Address: (https?:\/\/\S+)$/m.exec(String(output || '').slice(0, 4000));
  return match ? match[1] : null;
}

export function toolLabel(name, args, item) {
  const value = args || {};
  const p = pathOf(value);
  switch (name) {
    case 'list_files':
      return p ? `Listed ${p}` : 'Listed files';
    case 'find_files':
      return `Looked for files named ${typeof value.glob === 'string' ? value.glob : '…'}`;
    case 'view_image':
      return p ? `Looked at ${p}` : 'Looked at a picture';
    case 'search_text':
      return `Searched for ${typeof value.query === 'string' ? value.query : 'text'}`;
    case 'read_file':
      return p ? `Read ${p}` : 'Read a file';
    case 'edit_file':
      return p ? `Edited ${p}` : 'Edited a file';
    case 'write_file':
      return p ? `Wrote ${p}` : 'Wrote a file';
    case 'delete_file':
      return p ? `Deleted ${p}` : 'Deleted a file';
    case 'check_syntax':
      return p ? `Checked ${p}` : 'Checked a file';
    case 'run_command': {
      const command = typeof value.command === 'string' && value.command !== '' ? value.command : 'a command';
      // A command that has not finished yet has not run; the line says whether
      // it waits for the person's decision or is running.
      if (item && item.status === 'running') return `${item.waiting === true ? 'Waiting to run' : 'Running'} ${command}`;
      let label = `Ran ${command}`;
      if (item && item.status === 'done') {
        const m = /(\d+) passed|# pass\s+(\d+)/.exec(item.output || '');
        const count = m ? (m[1] !== undefined ? m[1] : m[2]) : null;
        if (count) label += `, ${count} passed`;
      }
      if (item && item.status === 'failed') label += ', failed';
      return label;
    }
    case 'web_search':
      return `Searched the web for ${typeof value.query === 'string' ? value.query : '…'}`;
    case 'browser_open':
      return `Opened ${typeof value.url === 'string' ? shortAddress(value.url) : 'a page'}`;
    case 'browser_read':
      return 'Read the page';
    case 'browser_click': {
      const page = pageAddress(item && item.output);
      return page ? `Clicked, now on ${shortAddress(page)}` : 'Clicked on the page';
    }
    case 'browser_type':
      return 'Typed into a field';
    case 'browser_scroll':
      return 'Scrolled the page';
    case 'browser_back':
      return 'Went back a page';
    case 'browser_screenshot':
      return 'Took a picture of the page';
    case 'update_plan':
      return 'Updated the plan';
    case 'save_notes':
      return 'Saved notes';
    default:
      return typeof name === 'string' && name !== '' ? name : 'Ran a tool';
  }
}

export function parseArgs(args) {
  if (typeof args !== 'string' || args === '') return {};
  try {
    const value = JSON.parse(args);
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}