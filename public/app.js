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

  // Home: paged browse feed. Search, category and ordering run in SQL, so the
  // feed reaches listings past the newest page; each request returns the cards
  // for one page and the grid is replaced or appended in place.
  const searchForm = document.querySelector('.search-wrap');
  const searchInput = searchForm?.querySelector('input[name="q"]');
  const clearSearchButton = document.querySelector('.search-clear');
  const categoryLinks = document.querySelectorAll('.category-bar [data-category]');
  const listingGrid = document.querySelector('#listing-grid');
  const loadMoreLink = document.querySelector('[data-load-more]');
  const listingCount = document.querySelector('.listing-count');
  const emptyState = document.querySelector('.empty-state');

  if (searchForm && searchInput && listingGrid) {
    const state = {
      q: searchInput.value.trim(),
      category: document.querySelector('.category-bar .chip.active')?.dataset.category || 'all',
      // A page served from the URL may already be several pages deep.
      page: Number(listingGrid.dataset.page) || 1,
    };
    let controller = null;
    let debounce = 0;

    // The hidden field is only rendered for a filtered page, so create it when
    // a chip switches the feed to a category.
    const setCategoryField = () => {
      if (state.category === 'all') {
        searchForm.querySelector('input[name="category"]')?.remove();
        return;
      }
      let field = searchForm.querySelector('input[name="category"]');
      if (!field) {
        field = document.createElement('input');
        field.type = 'hidden';
        field.name = 'category';
        searchForm.append(field);
      }
      field.value = state.category;
    };

    const feedUrl = (page, partial) => {
      const params = new URLSearchParams();
      if (state.q) params.set('q', state.q);
      if (state.category !== 'all') params.set('category', state.category);
      if (page > 1) params.set('page', String(page));
      if (partial) params.set('partial', '1');
      const query = params.toString();
      return `/home${query ? `?${query}` : ''}`;
    };

    const paint = (total, hasMore) => {
      if (listingCount) listingCount.textContent = `${total} ${total === 1 ? 'item' : 'items'}`;
      if (emptyState) {
        emptyState.textContent = state.q
          ? 'No listings match your search.'
          : state.category === 'all'
            ? 'No listings yet. Be the first to post!'
            : 'No listings in this category yet.';
        emptyState.hidden = total > 0;
      }
      if (clearSearchButton) clearSearchButton.hidden = !state.q;
      // Keep the no-JS form in step with the chip that is now active.
      setCategoryField();
      categoryLinks.forEach((link) => {
        const isActive = (link.dataset.category || 'all') === state.category;
        link.classList.toggle('active', isActive);
        if (isActive) link.setAttribute('aria-current', 'page');
        else link.removeAttribute('aria-current');
      });
      if (loadMoreLink) {
        loadMoreLink.href = `${feedUrl(state.page + 1)}#listing-grid`;
        loadMoreLink.hidden = !hasMore;
      }
    };

    const load = async (page, { append }) => {
      controller?.abort();
      controller = new AbortController();
      const response = await fetch(feedUrl(page, true), {
        signal: controller.signal,
        headers: { Accept: 'text/html' },
      });
      if (!response.ok) throw new Error(`Browse page ${page} failed with ${response.status}.`);

      const template = document.createElement('template');
      template.innerHTML = (await response.text()).trim();
      const cards = [...template.content.children];
      if (append) listingGrid.append(...cards);
      else listingGrid.replaceChildren(...cards);

      state.page = page;
      paint(
        Number(response.headers.get('X-Total-Count') || 0),
        response.headers.get('X-Has-More') === '1',
      );
      // Keep the address bar on the same view, so a reload shows it again.
      history.replaceState(null, '', feedUrl(page));
    };

    const refresh = () => {
      load(1, { append: false }).catch((error) => {
        if (error.name !== 'AbortError') console.error('Browse feed failed:', error);
      });
    };

    searchForm.addEventListener('submit', (event) => {
      event.preventDefault();
      state.q = searchInput.value.trim();
      refresh();
    });
    searchInput.addEventListener('input', () => {
      window.clearTimeout(debounce);
      debounce = window.setTimeout(() => {
        state.q = searchInput.value.trim();
        refresh();
      }, 300);
    });
    clearSearchButton?.addEventListener('click', () => {
      searchInput.value = '';
      state.q = '';
      searchInput.focus();
      refresh();
    });
    categoryLinks.forEach((link) => {
      link.addEventListener('click', (event) => {
        event.preventDefault();
        state.category = link.dataset.category || 'all';
        refresh();
      });
    });
    loadMoreLink?.addEventListener('click', (event) => {
      event.preventDefault();
      load(state.page + 1, { append: true }).catch((error) => {
        if (error.name === 'AbortError') return;
        console.error('Browse feed failed:', error);
        // The link still works without JavaScript; fall back to it.
        window.location.href = loadMoreLink.href;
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

  // Custom confirm dialog matching the dark theme (replaces native confirm()).
  // Bound per button and re-run after the admin panel swaps in live results, so
  // cards that arrive later keep the dialog instead of submitting immediately.
  const bindConfirmButtons = () => {
    const confirmButtons = document.querySelectorAll('button[data-confirm]:not([data-confirm-bound])');
    if (!confirmButtons.length) return;

    let dialog = document.getElementById('app-confirm-dialog');
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.id = 'app-confirm-dialog';
      dialog.className = 'confirm-dialog';
      dialog.innerHTML = '<div class="confirm-dialog-body"><p class="confirm-message"></p><div class="confirm-actions"><button type="button" class="confirm-cancel">Cancel</button><button type="button" class="confirm-ok">Confirm</button></div></div>';
      document.body.appendChild(dialog);
      dialog.addEventListener('click', (event) => {
        if (event.target !== dialog) return;
        if (typeof dialog.close === 'function') dialog.close();
        else dialog.removeAttribute('open');
      });
    }
    const messageEl = dialog.querySelector('.confirm-message');
    const okBtn = dialog.querySelector('.confirm-ok');
    const cancelBtn = dialog.querySelector('.confirm-cancel');

    confirmButtons.forEach((button) => {
      button.dataset.confirmBound = 'true';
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
  };
  bindConfirmButtons();

  // Live admin search: as the admin types, refetch the current view and swap in
  // just the results, so the list narrows without a reload or an Enter press.
  const adminSearchForm = document.querySelector('form[data-admin-search]');
  const adminResults = document.getElementById('admin-results');
  if (adminSearchForm && adminResults) {
    const searchInput = adminSearchForm.querySelector('input[name="q"]');
    const sortSelect = adminSearchForm.querySelector('select[name="sort"]');
    let typingTimer = null;
    let request = null;

    const refreshResults = async () => {
      const url = new URL(adminSearchForm.action, window.location.origin);
      new FormData(adminSearchForm).forEach((value, key) => {
        if (String(value).trim()) url.searchParams.set(key, value);
      });

      // A sort change can overtake a slow search; drop the older response.
      request?.abort();
      request = new AbortController();

      try {
        const response = await fetch(url, { signal: request.signal });
        if (!response.ok) return;

        const fresh = new DOMParser()
          .parseFromString(await response.text(), 'text/html')
          .getElementById('admin-results');
        if (!fresh) return;

        adminResults.innerHTML = fresh.innerHTML;
        window.history.replaceState(null, '', url);
        bindConfirmButtons();
      } catch (error) {
        if (error.name !== 'AbortError') console.error('Live admin search failed.', error);
      }
    };

    searchInput?.addEventListener('input', () => {
      clearTimeout(typingTimer);
      typingTimer = setTimeout(refreshResults, 300);
    });

    sortSelect?.addEventListener('change', () => {
      clearTimeout(typingTimer);
      refreshResults();
    });
  }
});
