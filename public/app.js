document.addEventListener('DOMContentLoaded', () => {
  // Navigation buttons
  document.querySelectorAll('[data-route]').forEach((button) => {
    button.addEventListener('click', () => {
      if (button.dataset.route) window.location.href = button.dataset.route;
    });
  });

  document.querySelectorAll('[data-toggle-password]').forEach((button) => {
    button.addEventListener('click', () => {
      const input = document.getElementById(button.getAttribute('aria-controls') || '');
      if (!(input instanceof HTMLInputElement)) return;
      const showPassword = input.type === 'password';
      input.type = showPassword ? 'text' : 'password';
      button.textContent = showPassword ? 'Hide' : 'Show';
      button.setAttribute('aria-pressed', String(showPassword));
    });
  });

  document.querySelectorAll('[data-dialog-open]').forEach((button) => {
    button.addEventListener('click', () => {
      const dialog = document.getElementById(button.dataset.dialogOpen || '');
      if (!dialog) return;
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', '');
    });
  });

  document.querySelectorAll('[data-dialog-close]').forEach((button) => {
    button.addEventListener('click', () => {
      const dialog = button.closest('dialog');
      if (!dialog) return;
      if (typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
    });
  });

  document.querySelectorAll('dialog').forEach((dialog) => {
    dialog.addEventListener('click', (event) => {
      if (event.target !== dialog) return;
      if (typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
    });
  });

  document.querySelectorAll('.rating-options').forEach((group) => {
    const updateRatingStars = () => {
      const selectedRating = Number(group.querySelector('input:checked')?.value || 0);
      group.querySelectorAll('[data-rating]').forEach((label) => {
        label.classList.toggle('is-selected', Number(label.dataset.rating) <= selectedRating);
      });
    };
    group.addEventListener('change', updateRatingStars);
    updateRatingStars();
  });

  document.querySelectorAll('[data-image-gallery]').forEach((gallery) => {
    const slides = Array.from(gallery.querySelectorAll('[data-gallery-open]'));
    if (!slides.length) return;

    const viewer = gallery.querySelector('[data-gallery-viewer]');
    const viewerImage = viewer?.querySelector('[data-viewer-image]');
    const galleryCounter = gallery.querySelector('[data-gallery-counter]');
    const viewerCounter = viewer?.querySelector('[data-viewer-counter]');
    let activeIndex = 0;

    const showSlide = (index) => {
      activeIndex = (index + slides.length) % slides.length;
      slides.forEach((slide, slideIndex) => {
        slide.hidden = slideIndex !== activeIndex;
      });
      if (galleryCounter) galleryCounter.textContent = `${activeIndex + 1} / ${slides.length}`;
      if (viewerCounter) viewerCounter.textContent = `${activeIndex + 1} / ${slides.length}`;

      const image = slides[activeIndex].querySelector('img');
      if (image && viewerImage) {
        viewerImage.src = image.currentSrc || image.src;
        viewerImage.alt = image.alt;
      }
    };

    const closeViewer = () => {
      if (!viewer) return;
      if (typeof viewer.close === 'function') viewer.close();
      else viewer.removeAttribute('open');
    };

    slides.forEach((slide, index) => {
      slide.addEventListener('click', () => {
        showSlide(index);
        if (!viewer) return;
        if (typeof viewer.showModal === 'function') viewer.showModal();
        else viewer.setAttribute('open', '');
      });
    });

    gallery.querySelector('[data-gallery-previous]')?.addEventListener('click', () => showSlide(activeIndex - 1));
    gallery.querySelector('[data-gallery-next]')?.addEventListener('click', () => showSlide(activeIndex + 1));
    viewer?.querySelector('[data-viewer-previous]')?.addEventListener('click', () => showSlide(activeIndex - 1));
    viewer?.querySelector('[data-viewer-next]')?.addEventListener('click', () => showSlide(activeIndex + 1));
    viewer?.querySelector('[data-gallery-close]')?.addEventListener('click', closeViewer);
    viewer?.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        showSlide(activeIndex - 1);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        showSlide(activeIndex + 1);
      }
    });
    showSlide(0);
  });

  // Home: instant search + category filter (listings are rendered by PHP)
  const searchInput = document.querySelector('.search-wrap input');
  const clearSearchButton = document.querySelector('.search-clear');
  const categoryButtons = document.querySelectorAll('.category-bar [data-category]');
  const listingCards = document.querySelectorAll('.listing-card');
  const listingCount = document.querySelector('.listing-count');
  const emptyState = document.querySelector('.empty-state');

  if (searchInput && categoryButtons.length) {
    let selectedCategory = 'all';

    const filterListings = () => {
      const query = searchInput.value.trim().toLocaleLowerCase();
      let visibleCount = 0;

      listingCards.forEach((card) => {
        const text = `${card.querySelector('h3')?.textContent || ''} ${card.querySelector('.label')?.textContent || ''}`.toLocaleLowerCase();
        const matchesCategory = selectedCategory === 'all' || card.dataset.category === selectedCategory;
        card.hidden = !(matchesCategory && (!query || text.includes(query)));
        if (!card.hidden) visibleCount += 1;
      });

      if (listingCount) listingCount.textContent = `${visibleCount} ${visibleCount === 1 ? 'item' : 'items'}`;
      if (emptyState && listingCards.length) {
        emptyState.textContent = 'No listings match your search.';
        emptyState.hidden = visibleCount > 0;
      }
      if (clearSearchButton) clearSearchButton.hidden = !searchInput.value;
    };

    searchInput.addEventListener('input', filterListings);
    clearSearchButton?.addEventListener('click', () => {
      searchInput.value = '';
      searchInput.focus();
      filterListings();
    });

    categoryButtons.forEach((button) => {
      button.addEventListener('click', () => {
        selectedCategory = button.dataset.category || 'all';
        categoryButtons.forEach((b) => {
          const isActive = b === button;
          b.classList.toggle('active', isActive);
          b.setAttribute('aria-pressed', String(isActive));
        });
        filterListings();
      });
    });
  }

  // Detail: copy contact
  document.querySelectorAll('[data-copy]').forEach((button) => {
    button.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(button.dataset.copy || '');
        const original = button.textContent;
        button.textContent = 'Copied';
        setTimeout(() => { button.textContent = original; }, 1200);
      } catch (error) {
        console.error('Copy failed:', error);
        const fallbackInput = button.closest('.reset-link-copy-row')?.querySelector('input');
        if (fallbackInput instanceof HTMLInputElement) {
          fallbackInput.focus();
          fallbackInput.select();
          button.textContent = 'Select and copy';
        }
      }
    });
  });

  // Admin: close the reset-link notice in place, no reload needed
  document.querySelectorAll('[data-dismiss-reset-link]').forEach((button) => {
    button.addEventListener('click', () => {
      const notice = button.closest('.reset-link-notice');
      const panel = notice ? notice.closest('.admin-panel') : null;
      if (notice) notice.remove();
      const next = panel ? panel.querySelector('.student-filter.active, .student-filter') : null;
      if (next instanceof HTMLElement) next.focus();
    });
  });

  // Upload boxes: show the chosen file name
  document.querySelectorAll('.upload-box input[type="file"]').forEach((input) => {
    input.addEventListener('change', () => {
      const label = input.closest('.upload-box').querySelector('.upload-title, .upload-text');
      if (!label) return;
      const selectedFiles = Array.from(input.files || []);
      const maxFiles = Number(input.dataset.maxFiles || 0);
      if (!selectedFiles.length) {
        label.textContent = label.dataset.defaultText || label.textContent;
      } else if (maxFiles && selectedFiles.length > maxFiles) {
        label.textContent = `Select no more than ${maxFiles} photos`;
      } else if (selectedFiles.length === 1) {
        label.textContent = selectedFiles[0].name;
      } else {
        label.textContent = `${selectedFiles.length} photos selected`;
      }
    });
  });

  // Custom confirm dialog matching the dark theme (replaces native confirm())
  const confirmButtons = document.querySelectorAll('button[data-confirm]');
  if (confirmButtons.length) {
    let dialog = document.getElementById('app-confirm-dialog');
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.id = 'app-confirm-dialog';
      dialog.className = 'confirm-dialog';
      dialog.innerHTML = '<div class="confirm-dialog-body"><p class="confirm-message"></p><div class="confirm-actions"><button type="button" class="confirm-cancel">Cancel</button><button type="button" class="confirm-ok">Confirm</button></div></div>';
      document.body.appendChild(dialog);
    }
    const messageEl = dialog.querySelector('.confirm-message');
    const okBtn = dialog.querySelector('.confirm-ok');
    const cancelBtn = dialog.querySelector('.confirm-cancel');

    confirmButtons.forEach((button) => {
      button.addEventListener('click', (event) => {
        const form = button.closest('form');
        if (!form) return;
        event.preventDefault();
        if (messageEl) messageEl.textContent = button.dataset.confirm || '';
        if (typeof dialog.showModal === 'function') dialog.showModal();
        else dialog.setAttribute('open', '');

        const cleanup = () => {
          okBtn.removeEventListener('click', onOk);
          cancelBtn.removeEventListener('click', onCancel);
        };
        const onOk = () => {
          cleanup();
          if (typeof dialog.close === 'function') dialog.close();
          else dialog.removeAttribute('open');
          if (typeof form.requestSubmit === 'function') form.requestSubmit(button);
          else form.submit();
        };
        const onCancel = () => {
          cleanup();
          if (typeof dialog.close === 'function') dialog.close();
          else dialog.removeAttribute('open');
        };
        okBtn.addEventListener('click', onOk, { once: true });
        cancelBtn.addEventListener('click', onCancel, { once: true });
      });
    });

    dialog.addEventListener('click', (event) => {
      if (event.target !== dialog) return;
      if (typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
    });
  }

  // Messages: unread badge polling
  const unreadBadges = document.querySelectorAll('[data-unread-badge]');
  if (unreadBadges.length) {
    const refreshUnread = async () => {
      try {
        const res = await fetch('/api/messages/unread-count');
        if (!res.ok) return;
        const data = await res.json();
        const count = Number(data.count || 0);
        unreadBadges.forEach((badge) => {
          if (count > 0) {
            badge.textContent = count > 99 ? '99+' : String(count);
            badge.hidden = false;
          } else {
            badge.hidden = true;
          }
        });
      } catch (error) {
        console.error('Unread count failed:', error);
      }
    };
    refreshUnread();
    setInterval(refreshUnread, 5000);
  }

  // Messages: thread polling
  const thread = document.querySelector('[data-thread-id]');
  if (thread) {
    const threadId = thread.dataset.threadId;
    const list = thread.querySelector('.message-list');
    let lastId = Number(thread.dataset.lastId || 0);
    const currentUserId = Number(thread.dataset.currentUser || 0);
    const poll = async () => {
      try {
        const res = await fetch(`/api/messages/${threadId}/poll?after=${lastId}`);
        if (!res.ok) return;
        const data = await res.json();
        if (!data.messages || !data.messages.length) return;
        for (const m of data.messages) {
          const isMine = Number(m.sender_id) === currentUserId;
          const art = document.createElement('article');
          art.className = `message ${isMine ? 'mine' : 'theirs'}`;
          art.dataset.messageId = m.id;
          const p = document.createElement('p');
          p.className = 'message-body';
          p.textContent = m.body;
          art.appendChild(p);
          const t = document.createElement('time');
          t.textContent = m.created_at;
          art.appendChild(t);
          list.appendChild(art);
          lastId = Math.max(lastId, Number(m.id));
        }
        thread.dataset.lastId = String(lastId);
        if (list) list.scrollTop = list.scrollHeight;
      } catch (error) {
        console.error('Thread poll failed:', error);
      }
    };
    setInterval(poll, 5000);
  }
});
