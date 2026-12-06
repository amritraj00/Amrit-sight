(function () {
  function initializeTutorWidget() {
    if (document.getElementById('classSightTutorWidget')) return;

    const widget = document.createElement('div');
    widget.id = 'classSightTutorWidget';

    const launcher = document.createElement('button');
    launcher.className = 'cs-tutor-launcher';
    launcher.type = 'button';
    launcher.setAttribute('aria-label', 'Open Concept Tutor');
    launcher.setAttribute('aria-expanded', 'false');
    launcher.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H6l-3 2v-6.5A7.5 7.5 0 1 1 20 11.5Z"></path><path d="M8 11h8M8 14h5"></path></svg>';

    const panel = document.createElement('section');
    panel.className = 'cs-tutor-panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Concept Diagnostic Assistant');
    panel.setAttribute('aria-modal', 'false');
    panel.hidden = true;

    const header = document.createElement('header');
    header.className = 'cs-tutor-header';
    const titleWrap = document.createElement('div');
    const title = document.createElement('div');
    title.className = 'cs-tutor-heading';
    title.textContent = 'Concept Diagnostic Assistant';
    const subtitle = document.createElement('div');
    subtitle.className = 'cs-tutor-subheading';
    subtitle.textContent = 'Ask about a lesson, concept, or any topic';
    titleWrap.append(title, subtitle);

    const closeButton = document.createElement('button');
    closeButton.className = 'cs-tutor-close';
    closeButton.type = 'button';
    closeButton.setAttribute('aria-label', 'Close Concept Tutor');
    closeButton.textContent = '×';
    header.append(titleWrap, closeButton);

    const messagesBox = document.createElement('div');
    messagesBox.className = 'cs-tutor-messages';
    messagesBox.setAttribute('aria-live', 'polite');
    panel.append(header, messagesBox);

    const form = document.createElement('form');
    form.className = 'cs-tutor-form';
    const input = document.createElement('input');
    input.className = 'cs-tutor-input';
    input.type = 'text';
    input.maxLength = 2000;
    input.placeholder = 'Ask a question…';
    input.autocomplete = 'off';
    input.required = true;
    input.setAttribute('aria-label', 'Ask the Concept Tutor');
    const sendButton = document.createElement('button');
    sendButton.className = 'cs-tutor-send';
    sendButton.type = 'submit';
    sendButton.textContent = 'Send';
    form.append(input, sendButton);

    const privacy = document.createElement('small');
    privacy.className = 'cs-tutor-privacy';
    privacy.textContent = 'AI answers use OpenRouter. Please do not share sensitive personal information.';
    panel.append(form, privacy);
    widget.append(panel, launcher);
    document.body.appendChild(widget);

    let history = [];
    let busy = false;

    function appendMessage(text, own, isError) {
      const message = document.createElement('p');
      message.className = `cs-tutor-message${own ? ' is-user' : ''}${isError ? ' is-error' : ''}`;
      message.textContent = text;
      messagesBox.appendChild(message);
      messagesBox.scrollTop = messagesBox.scrollHeight;
    }

    function open() {
      panel.hidden = false;
      launcher.setAttribute('aria-expanded', 'true');
      launcher.setAttribute('aria-label', 'Close Concept Tutor');
      input.focus();
    }

    function close() {
      panel.hidden = true;
      launcher.setAttribute('aria-expanded', 'false');
      launcher.setAttribute('aria-label', 'Open Concept Tutor');
      launcher.focus();
    }

    appendMessage('Hi! Ask me about a lesson, concept, or any other topic.', false, false);
    launcher.addEventListener('click', () => panel.hidden ? open() : close());
    closeButton.addEventListener('click', close);
    document.addEventListener('classsight:open-tutor', open);
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !panel.hidden) close();
    });

    form.addEventListener('submit', async event => {
      event.preventDefault();
      const text = input.value.trim();
      if (!text || busy) return;

      const messages = [...history, { role: 'user', content: text }].slice(-11);
      appendMessage(text, true, false);
      input.value = '';
      busy = true;
      input.disabled = true;
      sendButton.disabled = true;
      sendButton.textContent = '…';
      try {
        if (!window.supabaseClient) throw new Error('Sign-in service is unavailable. Please refresh and try again.');
        const { data, error } = await window.supabaseClient.auth.getSession();
        if (error) throw new Error(error.message || 'Could not verify your sign-in.');
        const accessToken = data.session && data.session.access_token;
        if (!accessToken) throw new Error('Your sign-in has expired. Please sign in again.');

        const response = await fetch('/api/tutor/chat', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ messages })
        });
        const result = await response.json().catch(() => null);
        if (!response.ok) {
          throw new Error(result && result.error ? result.error : 'The AI tutor could not answer right now.');
        }
        if (!result || typeof result.answer !== 'string' || !result.answer.trim()) {
          throw new Error('The AI tutor returned an empty answer. Please try again.');
        }

        appendMessage(result.answer.trim(), false, false);
        history = [...messages, { role: 'assistant', content: result.answer.trim() }].slice(-10);
      } catch (error) {
        appendMessage(error.message || 'Could not get an answer. Please try again.', false, true);
      } finally {
        busy = false;
        input.disabled = false;
        sendButton.disabled = false;
        sendButton.textContent = 'Send';
        input.focus();
      }
    });

    window.classSightTutor = { open, close };
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initializeTutorWidget, { once: true });
  } else {
    initializeTutorWidget();
  }
})();
