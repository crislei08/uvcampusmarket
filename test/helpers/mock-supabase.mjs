// A small stand-in for Supabase's PostgREST endpoint, used by the route tests.
//
// It answers `from('table')` queries with rows from an in-memory table, applies
// the filters the app actually sends (`eq`, `neq`, `in`, `is`) and records every
// write so a test can assert on what the route tried to insert. Writes are not
// applied to the fixture data: each test asserts on the request, not on a
// second read of a page, which keeps the fixtures deterministic.
import http from 'node:http';

function matches(row, params) {
  for (const [key, value] of params) {
    if (value.startsWith('eq.')) {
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
    }
  }
  return true;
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
    /** table -> { code, message } to answer inserts with an error */
    rejectInserts: new Map(),
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://mock');
    const table = url.pathname.replace('/rest/v1/', '');
    const params = [...url.searchParams];
    const filters = params.filter(([key]) => key !== 'select' && key !== 'order');
    const raw = req.method === 'GET' || req.method === 'HEAD' ? '' : await readBody(req);
    const body = raw ? JSON.parse(raw) : null;

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      state.writes.push({ method: req.method, table, body });
    }

    const rejection = state.rejectInserts.get(table);
    if (rejection && (req.method === 'POST' || req.method === 'PATCH')) {
      res.writeHead(400, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ code: rejection.code, message: rejection.message, details: null, hint: null }));
    }

    const rows = (state.tables[table] ?? []).filter((item) => matches(item, filters));

    if (req.method === 'HEAD') {
      res.writeHead(200, { 'content-range': `0-0/${rows.length}`, 'content-type': 'application/json' });
      return res.end();
    }

    // An insert or update echoes the rows it touched, the way Supabase does with
    // `.select()`; the amount of data is enough for the handlers' length checks.
    const payload = req.method === 'POST' && body ? [].concat(body) : rows;
    res.writeHead(req.method === 'POST' ? 201 : 200, {
      'content-type': 'application/json',
      'content-range': `0-${Math.max(payload.length - 1, 0)}/${payload.length}`,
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
    /** Make every insert and update of `table` fail, like a missing column. */
    rejectTable(table, error = { code: 'PGRST204', message: `Could not find the table '${table}'` }) {
      state.rejectInserts.set(table, error);
    },
    /** Undo rejectTable and forget recorded writes. */
    reset() {
      state.writes.length = 0;
      state.rejectInserts.clear();
    },
  };
}
