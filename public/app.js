const socket = io();

// DOM elements
const connectBtn = document.getElementById('connectBtn');
const userIdInput = document.getElementById('userId');
const statusArea = document.getElementById('statusArea');
const selfIdEl = document.getElementById('selfId');
const otherStatusEl = document.getElementById('otherStatus');
const errorMsgEl = document.getElementById('errorMsg');
const callControls = document.getElementById('callControls');
const callBtn = document.getElementById('callBtn');
const incomingCallUI = document.getElementById('incomingCallUI');
const answerBtn = document.getElementById('answerBtn');
const rejectBtn = document.getElementById('rejectBtn');
const muteBtn = document.getElementById('muteBtn');
const endCallBtn = document.getElementById('endCallBtn');
const callStatusEl = document.getElementById('callStatus');
const callTimerEl = document.getElementById('callTimer');

let myUserId = null;
let otherUserId = null;
let otherOnline = false;
let inCall = false;
let pc = null;
let localStream = null;
let startTime = null;
let timer = null;

const config = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] };

// Global diagnostic catch-all logger
socket.onAny((eventName, ...args) => {
    console.log(`[SOCKET INCOMING EVENT]: "${eventName}"`, args);
});

// ---------- REGISTRATION ----------
connectBtn.onclick = () => {
    const id = userIdInput.value.trim();
    if (id !== '1' && id !== '2') return showError('Enter 1 or 2');
    socket.emit('register', { userId: id });
    clearError();
};

socket.on('registered', (data) => {
    myUserId = data.userId;
    otherUserId = myUserId === '1' ? '2' : '1';
    selfIdEl.textContent = `You are User ${myUserId}`;
    statusArea.classList.remove('hidden');
    userIdInput.disabled = true;
    connectBtn.disabled = true;
    callBtn.textContent = `Call User ${otherUserId}`;
    callControls.classList.remove('hidden');
    updateCallBtn();
});

socket.on('user-status', (data) => {
    if (String(data.userId) === String(otherUserId)) {
        otherOnline = data.online;
        otherStatusEl.textContent = `User ${data.userId} is ${data.online ? 'Online 🟢' : 'Offline 🔴'}`;
        updateCallBtn();
    }
});

// ---------- CALLER ACTIONS ----------
callBtn.onclick = () => {
    if (!otherOnline) return showError('User offline');
    if (inCall) return showError('Already in call');
    
    console.log('[CLIENT] Initiating outbound call signal...');
    socket.emit('call');
    callStatusEl.textContent = 'Calling...';
    callBtn.disabled = true;
    clearError();
};

socket.on('call-accepted', () => {
    console.log('[CLIENT] Call acknowledged by server. Ringing...');
    callStatusEl.textContent = 'Ringing...';
    inCall = true;
});

// ---------- CALLEE ACTIONS ----------
socket.on('incoming-call', (data) => {
    console.log(`[CLIENT] Processing incoming call from User ${data.from}`);
    callStatusEl.textContent = `Incoming call from User ${data.from}`;
    incomingCallUI.classList.remove('hidden');
    callBtn.classList.add('hidden');
});

answerBtn.onclick = async () => {
    console.log('[CLIENT] Answer button tapped. Requesting hardware devices...');
    incomingCallUI.classList.add('hidden');
    callStatusEl.textContent = 'Connecting...';
    
    try {
        localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        console.log('[CLIENT] Mic permissions granted.');
        
        createPeerConnection();
        localStream.getTracks().forEach(t => pc.addTrack(t, localStream));
        
        socket.emit('call-answered');
        console.log('[CLIENT] Dispatched call-answered event to server.');
        inCall = true;
        startTimer();
    } catch (e) {
        console.error('[CLIENT] Media device failure:', e);
        showError('Microphone access denied');
        socket.emit('call-ended');
        resetCall();
    }
};

rejectBtn.onclick = () => {
    socket.emit('call-rejected');
    resetCall();
};

// ---------- CALLER RECEIVES ANSWER EVENT ----------
socket.on('call-answered', async () => {
    console.log('[CLIENT] Success! Received call-answered back from the callee.');
    try {
        localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        console.log('[CLIENT] Caller mic access granted. Initializing WebRTC handshake...');
        
        createPeerConnection();
        localStream.getTracks().forEach(t => pc.addTrack(t, localStream));
        
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        socket.emit('offer', pc.localDescription);
        
        callStatusEl.textContent = 'Connecting...';
    } catch (e) {
        console.error('[CLIENT] Handshake initialization aborted:', e);
        showError('Failed to capture local stream media');
        endCall();
    }
});

// ---------- PEER CONNECTION ENGINE ----------
function createPeerConnection() {
    console.log('[CLIENT] Creating fresh RTCPeerConnection instance...');
    pc = new RTCPeerConnection(config);

    pc.onicecandidate = e => {
        if (e.candidate) {
            socket.emit('ice-candidate', e.candidate);
        }
    };

    pc.oniceconnectionstatechange = () => {
        const state = pc.iceConnectionState;
        console.log('[CLIENT] ICE Engine State Change:', state);
        if (state === 'connected' || state === 'completed') {
            callStatusEl.textContent = 'Connected';
            startTimer();
            showConnectedUI();
        } else if (state === 'disconnected' || state === 'failed') {
            callStatusEl.textContent = 'Connection lost';
            resetCall();
        }
    };

    pc.ontrack = e => {
        console.log('[CLIENT] Inbound remote audio track detected.');
        const audio = document.createElement('audio');
        audio.autoplay = true;
        audio.srcObject = e.streams[0];
        document.body.appendChild(audio);
    };
}

// ---------- SIGNALING HANDLERS ----------
socket.on('offer', async (desc) => {
    console.log('[CLIENT] WebRTC Offer descriptor received.');
    if (!pc) createPeerConnection();
    await pc.setRemoteDescription(new RTCSessionDescription(desc));
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    socket.emit('answer', pc.localDescription);
});

socket.on('answer', async (desc) => {
    console.log('[CLIENT] WebRTC Answer descriptor received.');
    if (pc) await pc.setRemoteDescription(new RTCSessionDescription(desc));
});

socket.on('ice-candidate', (cand) => {
    if (pc) pc.addIceCandidate(new RTCIceCandidate(cand)).catch(console.error);
});

// ---------- UI CONTROLS & TIMERS ----------
muteBtn.onclick = () => {
    if (!localStream) return;
    const track = localStream.getAudioTracks()[0];
    if (track) {
        track.enabled = !track.enabled;
        muteBtn.textContent = track.enabled ? 'Mute' : 'Unmute';
        muteBtn.classList.toggle('muted', !track.enabled);
    }
};

endCallBtn.onclick = endCall;

function endCall() {
    socket.emit('call-ended');
    resetCall();
}

socket.on('call-ended', () => {
    console.log('[CLIENT] Call terminated by remote peer.');
    resetCall();
    callStatusEl.textContent = 'Call ended';
});

function startTimer() {
    if (timer) return;
    startTime = Date.now();
    callTimerEl.classList.remove('hidden');
    timer = setInterval(() => {
        const elapsed = Math.floor((Date.now() - startTime) / 1000);
        const min = String(Math.floor(elapsed / 60)).padStart(2, '0');
        const sec = String(elapsed % 60).padStart(2, '0'); // Stale extra parenthesis fixed here
        callTimerEl.textContent = `${min}:${sec}`;
    }, 1000);
}

function showConnectedUI() {
    muteBtn.classList.remove('hidden');
    endCallBtn.classList.remove('hidden');
    callBtn.classList.add('hidden');
    incomingCallUI.classList.add('hidden');
}

function resetCall() {
    if (pc) { pc.close(); pc = null; }
    if (localStream) { localStream.getTracks().forEach(t => t.stop()); localStream = null; }
    document.querySelectorAll('audio').forEach(a => a.remove());
    if (timer) { clearInterval(timer); timer = null; }
    callTimerEl.classList.add('hidden');
    muteBtn.classList.add('hidden');
    endCallBtn.classList.add('hidden');
    incomingCallUI.classList.add('hidden');
    callBtn.classList.remove('hidden');
    inCall = false;
    updateCallBtn();
}

function updateCallBtn() {
    callBtn.disabled = !otherOnline || inCall;
}

function showError(msg) { errorMsgEl.textContent = msg; }
function clearError() { errorMsgEl.textContent = ''; }
socket.on('connect_error', () => showError('Server connection failed.'));