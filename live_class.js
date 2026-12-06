import { Room, RoomEvent, Track } from 'https://cdn.jsdelivr.net/npm/livekit-client@2/+esm';

let room = null;
let displayName = '';
let currentRole = '';
let currentMeetingId = '';
let localScreenPublication = null;
let studentAttentionCleanup = null;
let studentAttentionAttempt = 0;
const studentTiles = new Map();
const remoteVideoElements = new Map();
let focusedStudentIdentity = '';
let focusedStudentTrack = null;

function updateFocusedStudentVideo() {
  const video = document.getElementById('focusedStudentVideo');
  const placeholder = document.getElementById('focusedStudentPlaceholder');
  if (!video || !placeholder) return;

  if (focusedStudentTrack) {
    focusedStudentTrack.detach(video);
    focusedStudentTrack = null;
  }
  video.pause();
  video.srcObject = null;
  video.style.display = 'none';

  const participant = room && focusedStudentIdentity
    ? room.remoteParticipants.get(focusedStudentIdentity)
    : null;
  const publications = participant ? Array.from(participant.videoTrackPublications.values()) : [];
  const publication = publications.find(item => item.source === Track.Source.Camera && item.isSubscribed && item.track)
    || publications.find(item => item.isSubscribed && item.track);
  if (!publication) {
    placeholder.style.display = focusedStudentIdentity ? 'grid' : 'none';
    return;
  }

  focusedStudentTrack = publication.track;
  focusedStudentTrack.attach(video);
  video.muted = true;
  video.style.display = 'block';
  placeholder.style.display = 'none';
  video.play().catch(error => console.warn('Focused student video playback needs user interaction:', error));
}

function clearFocusedStudent() {
  focusedStudentIdentity = '';
  updateFocusedStudentVideo();
}

function stopStudentAttentionTracking() {
  studentAttentionAttempt++;
  if (studentAttentionCleanup) {
    studentAttentionCleanup();
    studentAttentionCleanup = null;
    const status = document.getElementById('studentAttentionStatus');
    if (status) status.textContent = 'Attention analysis stopped.';
  }
  const faceVisibilityCallback = window.onStudentFaceVisibility;
  if (typeof faceVisibilityCallback === 'function') faceVisibilityCallback(true);
}

function notifyStudentMediaState(camera, microphone) {
  const callback = window.onStudentMediaState;
  if (typeof callback !== 'function') return;
  const state = {};
  if (typeof camera === 'boolean') state.camera = camera;
  if (typeof microphone === 'boolean') state.microphone = microphone;
  callback(state);
}

function notifyRemoteParticipants() {
  if (!room) return;
  const allParticipants = Array.from(room.remoteParticipants.values());
  const participants = currentRole === 'admin'
    ? allParticipants.filter(participant => participant.identity.startsWith('client-'))
    : allParticipants;
  if (currentRole === 'admin') {
    const activeIdentities = new Set(participants.map(participant => participant.identity));
    participants.forEach(getStudentTile);
    for (const [identity, tile] of studentTiles) {
      if (!activeIdentities.has(identity)) {
        tile.remove();
        studentTiles.delete(identity);
      }
    }
    if (focusedStudentIdentity && !activeIdentities.has(focusedStudentIdentity)) {
      clearFocusedStudent();
    }
    const emptyState = document.getElementById('studentMediaEmpty');
    if (emptyState) emptyState.style.display = participants.length ? 'none' : 'block';
  }
  const callback = window.onLiveClassParticipants;
  if (typeof callback === 'function') {
    callback(participants.map(participant => ({
      identity: participant.identity,
      name: participant.name || 'Student'
    })));
  }
}

function restrictStudentMediaToTeachers() {
  if (!room || currentRole !== 'client') return;
  const teacherPermissions = Array.from(room.remoteParticipants.values())
    .filter(participant => participant.identity.startsWith('admin-'))
    .map(participant => ({ participantIdentity: participant.identity, allowAll: true }));
  room.localParticipant.setTrackSubscriptionPermissions(false, teacherPermissions);
}

function getStudentTile(participant) {
  if (studentTiles.has(participant.identity)) return studentTiles.get(participant.identity);
  const grid = document.getElementById('studentMediaGrid');
  if (!grid) return null;

  const tile = document.createElement('article');
  tile.className = 'student-media-tile';
  tile.dataset.participantIdentity = participant.identity;
  const heading = document.createElement('div');
  heading.className = 'student-media-heading';
  const title = document.createElement('strong');
  title.textContent = participant.name || 'Student';
  const focusButton = document.createElement('button');
  focusButton.type = 'button';
  focusButton.className = 'student-media-focus';
  focusButton.textContent = 'Focus';
  focusButton.setAttribute('aria-pressed', 'false');
  focusButton.addEventListener('click', () => {
    const callback = window.onStudentFocusRequested;
    if (typeof callback === 'function') callback(participant.identity, participant.name || 'Student');
  });
  heading.append(title, focusButton);
  const videos = document.createElement('div');
  videos.className = 'student-media-videos';
  const waiting = document.createElement('div');
  waiting.className = 'student-media-waiting';
  waiting.textContent = 'Camera/screen not shared';
  const scoreBadge = document.createElement('span');
  scoreBadge.className = 'student-media-score';
  scoreBadge.hidden = true;
  tile.append(heading, videos, waiting, scoreBadge);
  grid.appendChild(tile);
  studentTiles.set(participant.identity, tile);
  return tile;
}

function attachRemoteTrack(track, publication, participant) {
  if (track.kind === Track.Kind.Video) {
    if (currentRole === 'client') {
      const video = document.getElementById('teacherVideo');
      const placeholder = document.getElementById('teacherVideoPlaceholder');
      if (video) {
        track.attach(video);
        video.style.display = 'block';
        if (placeholder) placeholder.style.display = 'none';
        video.play().catch(error => console.warn('Teacher video playback needs user interaction:', error));
      }
    } else if (currentRole === 'admin' && participant) {
      const tile = getStudentTile(participant);
      if (!tile) return;
      const videos = tile.querySelector('.student-media-videos');
      const video = document.createElement('video');
      video.autoplay = true;
      video.playsInline = true;
      video.muted = true;
      video.controls = true;
      video.dataset.trackSid = track.sid;
      videos.appendChild(video);
      track.attach(video);
      video.play().catch(error => console.warn('Student video playback needs user interaction:', error));
      const waiting = tile.querySelector('.student-media-waiting');
      if (waiting) waiting.remove();
      remoteVideoElements.set(track.sid, video);
      if (participant.identity === focusedStudentIdentity) updateFocusedStudentVideo();
    }
  } else if (track.kind === Track.Kind.Audio) {
    const audio = track.attach();
    audio.autoplay = true;
    audio.controls = true;
    audio.setAttribute('playsinline', '');
    audio.style.display = 'block';
    audio.style.width = '100%';
    const container = document.getElementById('liveAudioTracks');
    if (container) container.appendChild(audio);
    audio.play().catch(error => console.warn('Class audio playback needs user interaction:', error));
  }
}

window.startLiveClass = async function(role, meetingTitle) {
  stopStudentAttentionTracking();
  if (room) await room.disconnect();

  const { data: authData, error: authError } = await window.supabaseClient.auth.getSession();
  if (authError) throw authError;
  const accessToken = authData.session && authData.session.access_token;
  if (!accessToken) throw new Error('Please sign in again before joining the live class.');

  const response = await fetch('/api/livekit/token', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ meetingTitle })
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Could not join the live class.');
  if (result.role !== role) throw new Error('Your account role does not match this live-class page.');

  currentRole = role;
  displayName = result.displayName;
  currentMeetingId = result.meetingId;
  localScreenPublication = null;
  studentTiles.clear();
  remoteVideoElements.clear();
  clearFocusedStudent();
  room = new Room({ adaptiveStream: true, dynacast: true });
  room.on(RoomEvent.ParticipantConnected, () => {
    restrictStudentMediaToTeachers();
    notifyRemoteParticipants();
  });
  room.on(RoomEvent.ParticipantDisconnected, participant => {
    const tile = studentTiles.get(participant.identity);
    if (tile) tile.remove();
    studentTiles.delete(participant.identity);
    notifyRemoteParticipants();
  });
  room.on(RoomEvent.LocalTrackUnpublished, publication => {
    if (currentRole === 'client') {
      if (publication.source === Track.Source.Camera) {
        stopStudentAttentionTracking();
        notifyStudentMediaState(false);
      } else if (publication.source === Track.Source.Microphone) {
        notifyStudentMediaState(undefined, false);
      }
    }
    if (publication.source === Track.Source.ScreenShare &&
        typeof window.onLiveClassScreenShareState === 'function') {
      window.onLiveClassScreenShareState(false);
    }
  });
  room.on(RoomEvent.TrackSubscribed, attachRemoteTrack);
  room.on(RoomEvent.TrackUnsubscribed, (track, publication, participant) => {
    track.detach();
    if (track === focusedStudentTrack) {
      focusedStudentTrack = null;
      updateFocusedStudentVideo();
    }
    if (track.kind === Track.Kind.Video && currentRole === 'client') {
      const video = document.getElementById('teacherVideo');
      const placeholder = document.getElementById('teacherVideoPlaceholder');
      if (video) video.style.display = 'none';
      if (placeholder) placeholder.style.display = 'grid';
    } else if (track.kind === Track.Kind.Video && participant) {
      const video = remoteVideoElements.get(track.sid);
      if (video) video.remove();
      remoteVideoElements.delete(track.sid);
      const tile = studentTiles.get(participant.identity);
      if (tile && tile.querySelectorAll('video').length === 0) {
        const waiting = document.createElement('div');
        waiting.className = 'student-media-waiting';
        waiting.textContent = 'Camera/screen not shared';
        tile.appendChild(waiting);
      }
    }
  });
  room.on(RoomEvent.DataReceived, (payload, participant) => {
    try {
      const message = JSON.parse(new TextDecoder().decode(payload));
      if (message.type === 'class-chat' && typeof message.text === 'string') {
        const callback = window.onLiveClassChatMessage;
        if (typeof callback === 'function') {
          callback({
            sender: message.sender || participant?.name || 'Class member',
            text: message.text,
            own: participant?.identity === room.localParticipant.identity
          });
          room.on(RoomEvent.Disconnected, stopStudentAttentionTracking);
        }
      }
    } catch (error) {
      console.error('Could not read live class message:', error);
    }
  });

  await room.connect(result.serverUrl, result.token);
  restrictStudentMediaToTeachers();
  notifyRemoteParticipants();
  return result;
};

window.stopLiveClass = async function() {
  stopStudentAttentionTracking();
  if (room && localScreenPublication) {
    try {
      await room.localParticipant.setScreenShareEnabled(false);
    } catch (error) {
      console.error('Could not stop screen sharing:', error);
    }
  }
  if (room) {
    await room.disconnect();
    room = null;
  }
  notifyStudentMediaState(false, false);
  currentRole = '';
  displayName = '';
  currentMeetingId = '';
  localScreenPublication = null;
  studentTiles.clear();
  remoteVideoElements.clear();
  const video = document.getElementById('teacherVideo');
  if (video) {
    video.pause();
    video.srcObject = null;
    video.style.display = 'none';
  }
  const placeholder = document.getElementById('teacherVideoPlaceholder');
  if (placeholder) placeholder.style.display = 'grid';
  const audioContainer = document.getElementById('liveAudioTracks');
  if (audioContainer) audioContainer.replaceChildren();
  const studentMediaGrid = document.getElementById('studentMediaGrid');
  if (studentMediaGrid) studentMediaGrid.replaceChildren();
  const emptyState = document.getElementById('studentMediaEmpty');
  if (emptyState) emptyState.style.display = 'block';
  clearFocusedStudent();
  if (typeof window.onLiveClassParticipants === 'function') {
    window.onLiveClassParticipants([]);
  }
};

window.focusLiveStudent = function(identity) {
  if (!room || currentRole !== 'admin') {
    throw new Error('Start the live class before focusing a student.');
  }
  if (!room.remoteParticipants.has(identity)) {
    throw new Error('That student is no longer connected to the live class.');
  }
  focusedStudentIdentity = identity;
  updateFocusedStudentVideo();
};

window.clearFocusedLiveStudent = clearFocusedStudent;

window.setTeacherCameraEnabled = async function(enabled) {
  if (!room || currentRole !== 'admin') throw new Error('Start the live class before changing camera settings.');
  const videoPublication = await room.localParticipant.setCameraEnabled(enabled);
  const screenSharePublication = room.localParticipant.getTrackPublication(Track.Source.ScreenShare);
  const video = document.getElementById('localVideo');
  if (enabled && videoPublication?.track && video && !screenSharePublication?.track) {
    videoPublication.track.attach(video);
    video.muted = true;
    video.style.display = 'block';
    document.getElementById('stagePlaceholder').style.display = 'none';
  } else if (!enabled && video && !screenSharePublication?.track) {
    video.pause();
    video.srcObject = null;
    video.style.display = 'none';
    document.getElementById('stagePlaceholder').style.display = 'block';
  }
};

window.setTeacherMediaEnabled = async function(enabled) {
  if (!room || currentRole !== 'admin') throw new Error('Start the live class before changing media settings.');
  await window.setTeacherCameraEnabled(enabled);
  try {
    await window.setTeacherMicEnabled(enabled);
  } catch (error) {
    if (enabled) await window.setTeacherCameraEnabled(false);
    throw error;
  }
};

window.setTeacherMicEnabled = async function(enabled) {
  if (!room || currentRole !== 'admin') throw new Error('Start the live class before changing microphone settings.');
  await room.localParticipant.setMicrophoneEnabled(enabled);
};

window.setStudentCameraEnabled = async function(enabled) {
  if (!room || currentRole !== 'client') throw new Error('Join the live class before changing camera settings.');
  if (!enabled) {
    stopStudentAttentionTracking();
    await room.localParticipant.setCameraEnabled(false);
    const preview = document.getElementById('studentLocalPreview');
    if (preview) {
      preview.pause();
      preview.srcObject = null;
      preview.style.display = 'none';
    }
    const status = document.getElementById('studentAttentionStatus');
    if (status) status.textContent = 'Camera is off. Attention analysis is stopped; microphone state is unchanged.';
    notifyStudentMediaState(false);
    return;
  }

  if (!window.supabaseClient || !currentMeetingId || !displayName) {
    throw new Error('Student account or class details are missing. Rejoin the live class and try again.');
  }
  const attentionAttempt = ++studentAttentionAttempt;
  restrictStudentMediaToTeachers();
  const videoPublication = await room.localParticipant.setCameraEnabled(true);
  try {
    if (!videoPublication || !videoPublication.track) {
      throw new Error('The student camera track is unavailable.');
    }
    const preview = document.getElementById('studentLocalPreview');
    if (preview) {
      videoPublication.track.attach(preview);
      preview.muted = true;
      preview.style.display = 'block';
    }

    const { startStudentAttentionTracking } = await import('./attention_tracker.js');
    const stopTracking = await startStudentAttentionTracking({
      cameraTrack: videoPublication.track,
      studentName: displayName,
      meetingId: currentMeetingId,
      supabaseClient: window.supabaseClient,
      onStatus: message => {
        const status = document.getElementById('studentAttentionStatus');
        if (status) status.textContent = message;
      },
      onFaceVisibility: faceVisible => {
        const callback = window.onStudentFaceVisibility;
        if (typeof callback === 'function') callback(faceVisible);
      }
    });
    if (attentionAttempt !== studentAttentionAttempt || !room || room.state !== 'connected') {
      stopTracking();
      throw new Error('Camera sharing was stopped before attention analysis finished starting.');
    }
    studentAttentionCleanup = stopTracking;
    notifyStudentMediaState(true);
  } catch (error) {
    stopStudentAttentionTracking();
    let cameraCleanupError = null;
    if (room && room.localParticipant) {
      try {
        await room.localParticipant.setCameraEnabled(false);
      } catch (cameraError) {
        console.error('Could not turn off student camera after attention analysis failed:', cameraError);
        cameraCleanupError = cameraError;
      }
    }
    if (cameraCleanupError) {
      const cleanupReason = cameraCleanupError.message || 'unknown error';
      const status = document.getElementById('studentAttentionStatus');
      if (status) {
        status.textContent = `Attention analysis failed: ${error.message || 'unknown error'}. Camera could not be turned off: ${cleanupReason}. Microphone state is unchanged.`;
      }
      notifyStudentMediaState(true);
      throw new Error(
        `Attention analysis failed: ${error.message || 'unknown error'}. Camera could not be turned off: ${cleanupReason}. Microphone state is unchanged.`
      );
    }

    const preview = document.getElementById('studentLocalPreview');
    if (preview) {
      preview.pause();
      preview.srcObject = null;
      preview.style.display = 'none';
    }
    const reason = error.message || 'unknown error';
    const status = document.getElementById('studentAttentionStatus');
    if (status) status.textContent = `Camera was turned off. Attention analysis could not start: ${reason}. Microphone state is unchanged.`;
    notifyStudentMediaState(false);
    throw new Error(`Camera was turned off because attention analysis could not start: ${reason}. Microphone state is unchanged.`);
  }
};

window.setStudentMicrophoneEnabled = async function(enabled) {
  if (!room || currentRole !== 'client') throw new Error('Join the live class before changing microphone settings.');
  await room.localParticipant.setMicrophoneEnabled(enabled);
  notifyStudentMediaState(undefined, enabled);
};

window.setLiveClassScreenShare = async function(enabled) {
  if (!room) throw new Error('Join the live class before sharing your screen.');
  restrictStudentMediaToTeachers();
  const publication = await room.localParticipant.setScreenShareEnabled(enabled);
  localScreenPublication = enabled ? publication : null;

  const preview = currentRole === 'admin'
    ? document.getElementById('localVideo')
    : document.getElementById('studentLocalPreview');
  if (enabled && publication?.track && preview) {
    publication.track.attach(preview);
    preview.muted = true;
    preview.style.display = 'block';
    const placeholder = document.getElementById('stagePlaceholder');
    if (placeholder) placeholder.style.display = 'none';
  } else if (!enabled && preview) {
    preview.pause();
    preview.srcObject = null;
    const cameraPublication = room.localParticipant.getTrackPublication(Track.Source.Camera);
    if (cameraPublication?.track) {
      cameraPublication.track.attach(preview);
      preview.style.display = 'block';
    } else {
      preview.style.display = 'none';
      const placeholder = document.getElementById('stagePlaceholder');
      if (placeholder) placeholder.style.display = 'block';
    }
  }
};

window.sendLiveClassChat = async function(text) {
  if (!room || room.state !== 'connected') throw new Error('Join the live class before sending a message.');
  const message = new TextEncoder().encode(JSON.stringify({
    type: 'class-chat',
    sender: displayName,
    text: String(text).trim().slice(0, 2000)
  }));
  await room.localParticipant.publishData(message, { reliable: true, topic: 'class-chat' });
};
