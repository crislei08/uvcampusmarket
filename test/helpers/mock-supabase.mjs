// A small stand-in for Supabase's PostgREST endpoint, used by the route tests.
//
// It answers `from('table')` queries with rows from an in-memory table, applies
// the filters the app actually sends (`eq`, `neq`, `in`, `is`, and the `or()`
// group the feed search uses), orders and pages like PostgREST (`order`,
// `offset`/`limit`, `Prefer: count=exact`) and records every write so a test can
// assert on what the route tried to insert. Writes are not applied to the
// fixture data: each test asserts on the request, not on a second read of a
// page, which keeps the fixtures deterministic.
import http from 'node:http';

const RESERVED = new Set(['select', 'order', 'offset', 'limit']);

/** `%` acts as the wildcard, everything else is literal. */
function ilike(value, pattern) {
  const source = String(pattern)
    .split('%')
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return new RegExp(`^${source}$`, 'i').test(String(value ?? ''));
}

/** Splits on commas that are not inside a nested `and(...)`/`or(...)` group. */
function splitTopLevel(text) {
  const parts = [];
  let depth = 0;
  let current = '';
  for (const char of text) {
    if (char === '(') depth += 1;
    if (char === ')') depth -= 1;
    if (char === ',' && depth === 0) {
      parts.push(current);
      current = '';
      continue;
    }
    current += char;
  }
  if (current) parts.push(current);
  return parts;
}

/** One `column.operator.value` clause, or a nested `and(...)`/`or(...)` group. */
function evalLogic(row, expression) {
  const text = expression.trim();
  const group = /^(and|or)\(([\s\S]*)\)$/.exec(text);
  if (group) {
    const results = splitTopLevel(group[2]).map((part) => evalLogic(row, part));
    return group[1] === 'and' ? results.every(Boolean) : results.some(Boolean);
  }

  const [column, operator, ...rest] = text.split('.');
  const wanted = rest.join('.');
  const actual = row[column];
  if (operator === 'ilike') return ilike(actual, wanted);
  if (operator === 'eq') return String(actual) === wanted;
  if (operator === 'is') return (actual === null ? 'null' : String(actual)) === wanted;
  if (operator === 'in') {
    const list = wanted
      .replace(/^\(|\)$/g, '')
      .split(',')
      .map((item) => item.replace(/^"|"$/g, ''));
    return list.includes(String(actual));
  }
  throw new Error(`mock-supabase: unsupported filter ${text}`);
}

/** PostgREST's `or=(title.ilike.%x%,and(a.ilike.%x%,b.ilike.%x%))` group. */
function matchesOr(row, value) {
  const body = value.startsWith('(') && value.endsWith(')') ? value.slice(1, -1) : value;
  return splitTopLevel(body).some((part) => evalLogic(row, part));
}

function matches(row, params) {
  for (const [key, value] of params) {
    // `users.status` filters an embedded resource; the fixtures join nothing.
    if (key.includes('.')) continue;
    if (key === 'or') {
      if (!matchesOr(row, value)) return false;
    } else if (value.startsWith('eq.')) {
      if (String(row[key]) !== value.slice(3)) return false;
    } else if (value.startsWith('neq.')) {
      if (String(row[key]) === value.slice(4)) return false;
    } else if (value.startsWith('in.(')) {
      const list = value
        .slice(4, -1)
        .split(',')
        .map((item) => item.replace(/^"|"$/g, ''));
      if (!list.includes(String(row[key]))) return false;
    } else if (value.startsWith('is.')) {
      const wanted = value.slice(3);
      const actual = row[key] === null ? 'null' : String(row[key]);
      if (actual !== wanted) return false;
    } else if (value.startsWith('ilike.')) {
      if (!ilike(row[key], value.slice(6))) return false;
    }
  }
  return true;
}

/** `order=created_at.desc,id.desc`, applied the way PostgREST does. */
function applyOrder(rows, order) {
  if (!order) return rows;
  const terms = order.split(',').map((part) => {
    const [column, direction] = part.trim().split('.');
    return { column, ascending: direction !== 'desc' };
  });
  return [...rows].sort((left, right) => {
    for (const { column, ascending } of terms) {
      if (left[column] === right[column]) continue;
      const compare = left[column] < right[column] ? -1 : 1;
      return ascending ? compare : -compare;
    }
    return 0;
  });
}

/** The slice `offset`/`limit` ask for, or every row when neither is set. */
function applyWindow(rows, url) {
  const offset = Number(url.searchParams.get('offset') ?? '0');
  const limit = url.searchParams.get('limit');
  const from = Number.isInteger(offset) && offset > 0 ? offset : 0;
  const to = limit === null ? rows.length : from + Number(limit);
  return { page: rows.slice(from, to), from };
}

async function readBody(req) {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  return raw;
}

export function createMockSupabase({ tables }) {
  const state = {
    tables,
    /** Every write request: { method, table, body } */
    writes: [],
    /** Every request's table and query string, newest last. */
    requests: [],
    /** table -> { code, message } to answer inserts with an error */
    rejectInserts: new Map(),
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://mock');
    const table = url.pathname.replace('/rest/v1/', '');
    const params = [...url.searchParams];
    const filters = params.filter(([key]) => !RESERVED.has(key));
    const raw = req.method === 'GET' || req.method === 'HEAD' ? '' : await readBody(req);
    const body = raw ? JSON.parse(raw) : null;

    state.requests.push({ method: req.method, table, query: url.search });

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      state.writes.push({ method: req.method, table, body });
    }

    const rejection = state.rejectInserts.get(table);
    if (rejection && (req.method === 'POST' || req.method === 'PATCH')) {
      res.writeHead(400, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ code: rejection.code, message: rejection.message, details: null, hint: null }));
    }

    const matched = applyOrder(
      (state.tables[table] ?? []).filter((item) => matches(item, filters)),
      url.searchParams.get('order'),
    );

    if (req.method === 'HEAD') {
      res.writeHead(200, { 'content-range': `0-0/${matched.length}`, 'content-type': 'application/json' });
      return res.end();
    }

    // An insert or update echoes the rows it touched, the way Supabase does with
    // `.select()`; the amount of data is enough for the handlers' length checks.
    const { page, from } = applyWindow(matched, url);
    const payload = req.method === 'POST' && body ? [].concat(body) : page;
    const total = req.method === 'POST' ? payload.length : matched.length;
    const end = payload.length ? from + payload.length - 1 : from;
    res.writeHead(req.method === 'POST' ? 201 : 200, {
      'content-type': 'application/json',
      'content-range': `${payload.length ? `${from}-${end}` : '*'}/${total}`,
    });
    res.end(JSON.stringify(payload));
  });

  return {
    url: '',
    writes: state.writes,
    async start() {
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      this.url = `http://127.0.0.1:${server.address().port}`;
      return this.url;
    },
    stop() {
      return new Promise((resolve) => server.close(resolve));
    },
    /** Writes recorded for one table, oldest first. */
    writesTo(table) {
      return state.writes.filter((write) => write.table === table);
    },
    /** The query string of the last request for one table, or ''. */
    lastQuery(table) {
      return state.requests.filter((request) => request.table === table).at(-1)?.query ?? '';
    },
    /** Make every insert and update of `table` fail, like a missing column. */
    rejectTable(table, error = { code: 'PGRST204', message: `Could not find the table '${table}'` }) {
      state.rejectInserts.set(table, error);
    },
    /** Undo rejectTable and forget recorded writes. */
    reset() {
      state.writes.length = 0;
      state.requests.length = 0;
      state.rejectInserts.clear();
    },
  };
}
