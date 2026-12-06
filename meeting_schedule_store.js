(function () {
  const endpoint = '/api/meetings';

  async function request(url, options) {
    const response = await window.fetch(url, {
      cache: 'no-store',
      credentials: 'same-origin',
      ...options
    });
    const result = await response.json();
    if (!response.ok) {
      throw new Error(result.error || 'Meeting schedules could not be updated.');
    }
    return result;
  }

  async function listUpcoming() {
    const result = await request(endpoint);
    if (!Array.isArray(result.meetings)) {
      throw new Error('The server returned an invalid meeting schedule list.');
    }
    const now = Date.now();
    return result.meetings
      .filter(meeting => {
        const start = Date.parse(meeting.scheduled_at);
        const duration = Number(meeting.duration_minutes);
        const durationMinutes = Number.isFinite(duration) && duration > 0 ? duration : 60;
        return meeting.status === 'scheduled' &&
          Number.isFinite(start) &&
          start + durationMinutes * 60000 > now;
      })
      .sort((a, b) => Date.parse(a.scheduled_at) - Date.parse(b.scheduled_at));
  }

  async function add(meeting) {
    const title = String(meeting.title || '').trim();
    const scheduledAt = new Date(meeting.scheduled_at);
    const duration = Number(meeting.duration_minutes);
    if (!title || !Number.isFinite(scheduledAt.getTime()) ||
        !Number.isInteger(duration) || duration < 1 || duration > 1440) {
      throw new Error('A valid title, future schedule, and duration are required.');
    }

    const result = await request(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title,
        host_name: String(meeting.host_name || 'Instructor'),
        scheduled_at: scheduledAt.toISOString(),
        duration_minutes: duration
      })
    });
    return result.meeting;
  }

  async function remove(id) {
    const result = await request(`${endpoint}/${encodeURIComponent(id)}`, { method: 'DELETE' });
    return result.deleted === true;
  }

  function subscribe(callback) {
    let refreshing = false;
    const refresh = async () => {
      if (refreshing || document.hidden) return;
      refreshing = true;
      try {
        await callback();
      } catch (error) {
        console.error('Could not refresh meeting schedules:', error);
      } finally {
        refreshing = false;
      }
    };
    const timer = window.setInterval(refresh, 15000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }

  window.classSightMeetings = Object.freeze({ add, listUpcoming, remove, subscribe });
})();
