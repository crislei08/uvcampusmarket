// Buyer-to-seller messaging: inbox, thread, and "message seller" entry point.
import { Hono } from 'hono';
import { currentUser, csrfField, flash, memberGuard, takeFlash, verifyCsrf } from '../lib/session.js';
import { db, row, rows as selectRows } from '../lib/supabase.js';
import {
  bottomNav,
  e,
  flashHtml,
  layout,
  profileImageUrl,
  timeAgo,
} from '../lib/html.js';

const messages = new Hono();

async function loadConversation(c, id, user) {
  const conv = await row(
    db(c.env).from('conversations').select('*').eq('id', id).limit(1),
    'load conversation',
  );
  if (!conv) return null;
  if (Number(conv.buyer_id) !== Number(user.id) && Number(conv.seller_id) !== Number(user.id)) {
    return null;
  }
  const otherId = Number(conv.buyer_id) === Number(user.id) ? conv.seller_id : conv.buyer_id;
  const other = await row(
    db(c.env).from('users').select('id,full_name,program,profile_image_path').eq('id', otherId).limit(1),
    'load conversation other',
  );
  let listing = null;
  if (conv.listing_id) {
    listing = await row(
      db(c.env).from('listings').select('id,title').eq('id', conv.listing_id).limit(1),
      'load conversation listing',
    );
  }
  return { ...conv, other, listing };
}

async function findOrCreateConversation(env, buyerId, sellerId, listingId) {
  let q = db(env)
    .from('conversations')
    .select('id')
    .eq('buyer_id', buyerId)
    .eq('seller_id', sellerId);
  if (listingId) q = q.eq('listing_id', listingId);
  else q = q.is('listing_id', null);
  const existing = await row(q.limit(1), 'find conversation');
  if (existing) return Number(existing.id);
  const inserted = await row(
    db(env)
      .from('conversations')
      .insert({ buyer_id: buyerId, seller_id: sellerId, listing_id: listingId || null })
      .select('id')
      .limit(1),
    'create conversation',
  );
  return Number(inserted.id);
}

async function markRead(env, conversationId, userId) {
  await db(env)
    .from('messages')
    .update({ read_at: new Date().toISOString() })
    .eq('conversation_id', conversationId)
    .neq('sender_id', userId)
    .is('read_at', null);
}

async function unreadTotal(env, userId) {
  const convs = await selectRows(
    db(env).from('conversations').select('id').or(`buyer_id.eq.${userId},seller_id.eq.${userId}`),
    'load user conversations',
  );
  const ids = convs.map((c) => c.id);
  if (!ids.length) return 0;
  const { count } = await db(env)
    .from('messages')
    .select('id', { count: 'exact', head: true })
    .in('conversation_id', ids)
    .neq('sender_id', userId)
    .is('read_at', null);
  return Number(count ?? 0);
}

// Inbox
messages.get('/messages', async (c) => {
  const user = await currentUser(c);
  const guard = await memberGuard(c, user);
  if (guard) return guard;

  const convs = await selectRows(
    db(c.env)
      .from('conversations')
      .select('*')
      .or(`buyer_id.eq.${user.id},seller_id.eq.${user.id}`)
      .order('updated_at', { ascending: false }),
    'load inbox',
  );

  // Load other users, listings, last messages, unread counts.
  const otherIds = [...new Set(convs.map((cv) => (Number(cv.buyer_id) === Number(user.id) ? cv.seller_id : cv.buyer_id)))];
  const others = otherIds.length
    ? await selectRows(db(c.env).from('users').select('id,full_name,profile_image_path').in('id', otherIds), 'load inbox others')
    : [];
  const otherMap = new Map(others.map((u) => [Number(u.id), u]));

  const listingIds = [...new Set(convs.map((cv) => cv.listing_id).filter(Boolean))];
  const listings = listingIds.length
    ? await selectRows(db(c.env).from('listings').select('id,title').in('id', listingIds), 'load inbox listings')
    : [];
  const listingMap = new Map(listings.map((l) => [Number(l.id), l]));

  const convIds = convs.map((cv) => cv.id);
  const allMessages = convIds.length
    ? await selectRows(
        db(c.env).from('messages').select('conversation_id,body,created_at,sender_id,read_at').in('conversation_id', convIds).order('created_at', { ascending: false }),
        'load inbox messages',
      )
    : [];

  const lastByConv = new Map();
  const unreadByConv = new Map();
  for (const m of allMessages) {
    if (!lastByConv.has(m.conversation_id)) lastByConv.set(m.conversation_id, m);
    if (Number(m.sender_id) !== Number(user.id) && !m.read_at) {
      unreadByConv.set(m.conversation_id, (unreadByConv.get(m.conversation_id) || 0) + 1);
    }
  }

  const csrf = await csrfField(c);

  const content = `  <main class="messages-shell">
    ${flashHtml(takeFlash(c))}
    <header class="messages-header">
      <h1>Messages</h1>
      <p class="messages-subtitle">Conversations with sellers and buyers.</p>
    </header>

    <section class="message-list" data-page-section="inbox">
${convs.length === 0
  ? '      <p class="empty-state">No conversations yet. Message a seller from a listing.</p>\n'
  : convs
      .map((cv) => {
        const other = otherMap.get(Number(cv.buyer_id) === Number(user.id) ? Number(cv.seller_id) : Number(cv.buyer_id));
        const listing = cv.listing_id ? listingMap.get(Number(cv.listing_id)) : null;
        const last = lastByConv.get(cv.id);
        const unread = unreadByConv.get(cv.id) || 0;
        const otherImage = profileImageUrl(other?.profile_image_path, other?.id);
        return `      <a class="conversation-card${unread ? ' has-unread' : ''}" href="/messages/${Number(cv.id)}">
        <div class="conversation-avatar${otherImage ? ' has-image' : ''}">
          ${otherImage ? `<img src="${e(otherImage)}" alt="">` : e((other?.full_name || '?').slice(0, 1).toUpperCase())}
        </div>
        <div class="conversation-body">
          <div class="conversation-top">
            <strong>${e(other?.full_name || 'Unknown')}</strong>
            <span class="conversation-time">${e(last ? timeAgo(last.created_at) : timeAgo(cv.created_at))}</span>
          </div>
          ${listing ? `<div class="conversation-listing">${e(listing.title)}</div>` : ''}
          <div class="conversation-preview">${e(last ? last.body.slice(0, 80) : 'No messages yet.')}</div>
        </div>
        ${unread ? `<span class="conversation-unread">${unread}</span>` : ''}
      </a>`;
      })
      .join('\n')}
    </section>
  </main>`;

  return c.html(
    layout({
      title: 'Messages',
      bodyPage: 'messages',
      pageCss: ['messages'],
      content,
    }),
  );
});

// Start a conversation from a listing
messages.get('/messages/start', async (c) => {
  const user = await currentUser(c);
  const guard = await memberGuard(c, user);
  if (guard) return guard;

  const listingId = Number.parseInt(c.req.query('listing') || '', 10);
  if (!Number.isInteger(listingId) || listingId < 1) {
    flash(c, 'That listing could not be found.');
    return c.redirect('/home');
  }
  const item = await row(db(c.env).from('listings').select('id,seller_id,status').eq('id', listingId).limit(1), 'load listing for message');
  if (!item || Number(item.seller_id) === Number(user.id)) {
    flash(c, 'You cannot message yourself.');
    return c.redirect('/home');
  }
  const convId = await findOrCreateConversation(c.env, Number(user.id), Number(item.seller_id), listingId);
  return c.redirect(`/messages/${convId}`);
});

// Thread view
messages.get('/messages/:id', async (c) => {
  const user = await currentUser(c);
  const guard = await memberGuard(c, user);
  if (guard) return guard;

  const id = Number.parseInt(c.req.param('id'), 10);
  if (!Number.isInteger(id) || id < 1) return c.text('Conversation not found.', 404);

  const conv = await loadConversation(c, id, user);
  if (!conv) {
    flash(c, 'Conversation not found.');
    return c.redirect('/messages');
  }

  const msgs = await selectRows(
    db(c.env).from('messages').select('id,sender_id,body,created_at').eq('conversation_id', id).order('created_at', { ascending: true }),
    'load messages',
  );

  await markRead(c.env, id, Number(user.id));

  const csrf = await csrfField(c);
  const lastId = msgs.length ? Number(msgs[msgs.length - 1].id) : 0;
  const otherImage = profileImageUrl(conv.other?.profile_image_path, conv.other?.id);

  const content = `  <main class="thread-shell" data-thread-id="${id}" data-last-id="${lastId}" data-current-user="${Number(user.id)}">
    ${flashHtml(takeFlash(c))}
    <header class="thread-header">
      <a class="back-btn" href="/messages" aria-label="Back to messages">←</a>
      <div class="thread-peer">
        <div class="thread-avatar${otherImage ? ' has-image' : ''}">
          ${otherImage ? `<img src="${e(otherImage)}" alt="">` : e((conv.other?.full_name || '?').slice(0, 1).toUpperCase())}
        </div>
        <div>
          <strong>${e(conv.other?.full_name || 'Unknown')}</strong>
          ${conv.listing ? `<div class="thread-listing">${e(conv.listing.title)}</div>` : ''}
        </div>
      </div>
    </header>

    <section class="message-list">
${msgs.length === 0 ? '      <p class="empty-state thread-empty">No messages yet. Say hello.</p>\n' : ''}${msgs
  .map((m) => {
    const isMine = Number(m.sender_id) === Number(user.id);
    return `      <article class="message ${isMine ? 'mine' : 'theirs'}" data-message-id="${Number(m.id)}">
        <p class="message-body">${e(m.body)}</p>
        <time>${e(timeAgo(m.created_at))}</time>
      </article>`;
  })
  .join('\n')}
    </section>

    <form class="thread-composer" method="post" action="/messages/${id}">
      ${csrf}
      <input type="hidden" name="action" value="send">
      <textarea name="body" rows="2" maxlength="2000" placeholder="Type a message…" required></textarea>
      <button type="submit">Send</button>
    </form>
  </main>`;

  return c.html(
    layout({
      title: `Chat with ${conv.other?.full_name || 'user'}`,
      bodyPage: 'thread',
      pageCss: ['messages'],
      content,
    }),
  );
});

// Send message
messages.post('/messages/:id', async (c) => {
  const user = await currentUser(c);
  const guard = await memberGuard(c, user);
  if (guard) return guard;

  const id = Number.parseInt(c.req.param('id'), 10);
  if (!Number.isInteger(id) || id < 1) return c.text('Conversation not found.', 404);

  const body = await c.req.parseBody();
  if (!(await verifyCsrf(c, body.csrf))) {
    return c.text('Your session expired. Go back, refresh the page and try again.', 419);
  }

  const conv = await loadConversation(c, id, user);
  if (!conv) {
    flash(c, 'Conversation not found.');
    return c.redirect('/messages');
  }

  const text = typeof body.body === 'string' ? body.body.trim() : '';
  if (!text || text.length > 2000) {
    flash(c, 'Message must be between 1 and 2000 characters.');
    return c.redirect(`/messages/${id}`);
  }

  await db(c.env).from('messages').insert({
    conversation_id: id,
    sender_id: Number(user.id),
    body: text,
  });
  await db(c.env).from('conversations').update({ updated_at: new Date().toISOString() }).eq('id', id);

  return c.redirect(`/messages/${id}`);
});

// Polling endpoint: new messages after :after
messages.get('/api/messages/:id/poll', async (c) => {
  const user = await currentUser(c);
  if (!user) return c.json({ error: 'unauthorized' }, 401);

  const id = Number.parseInt(c.req.param('id'), 10);
  if (!Number.isInteger(id) || id < 1) return c.json({ error: 'not found' }, 404);

  const conv = await loadConversation(c, id, user);
  if (!conv) return c.json({ error: 'not found' }, 404);

  const after = Number.parseInt(c.req.query('after') || '0', 10);
  const msgs = await selectRows(
    db(c.env)
      .from('messages')
      .select('id,sender_id,body,created_at')
      .eq('conversation_id', id)
      .gt('id', Number.isInteger(after) ? after : 0)
      .order('created_at', { ascending: true }),
    'poll messages',
  );

  await markRead(c.env, id, Number(user.id));

  return c.json({
    messages: msgs.map((m) => ({
      id: Number(m.id),
      sender_id: Number(m.sender_id),
      body: m.body,
      created_at: m.created_at,
    })),
  });
});

// Unread count endpoint
messages.get('/api/messages/unread-count', async (c) => {
  const user = await currentUser(c);
  if (!user) return c.json({ count: 0 });
  const count = await unreadTotal(c.env, Number(user.id));
  return c.json({ count });
});

export default messages;
export { unreadTotal };
