const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static('public'));

// Track call state globally
let activeCall = false;
let callParticipants = null; // { callerId, calleeId }

io.on('connection', (socket) => {
    let currentUserId = null;

    // ---- REGISTRATION (Using Rooms) ----
    socket.on('register', (data) => {
        const userId = String(data.userId);
        if (userId !== '1' && userId !== '2') {
            return socket.emit('error', { message: 'Only 1 or 2 allowed.' });
        }

        currentUserId = userId;
        socket.join(userId); // Put user into a room named after their ID
        
        console.log(`[SERVER] User ${userId} joined room. Socket: ${socket.id}`);
        socket.emit('registered', { userId });

        // Broadcast online status
        const otherId = userId === '1' ? '2' : '1';
        io.to(otherId).emit('user-status', { userId, online: true });
        
        // Check if the other user is already online
        const otherRoom = io.sockets.adapter.rooms.get(otherId);
        const otherOnline = otherRoom && otherRoom.size > 0;
        socket.emit('user-status', { userId: otherId, online: !!otherOnline });
    });

    // ---- INITIATE CALL ----
    socket.on('call', () => {
        if (!currentUserId) return;
        
        if (activeCall) {
            return socket.emit('call-error', { message: 'A call is already in progress.' });
        }

        const calleeId = currentUserId === '1' ? '2' : '1';
        
        activeCall = true;
        callParticipants = { callerId: currentUserId, calleeId: calleeId };

        console.log(`[SERVER] Call routing: ${currentUserId} -> ${calleeId}`);
        
        // Tell callee there's a phone ringing
        io.to(calleeId).emit('incoming-call', { from: currentUserId });
        // Tell caller to switch UI to "Ringing..."
        socket.emit('call-accepted'); 
    });

    // ---- ANSWER CALL ----
    socket.on('call-answered', () => {
        console.log(`[SERVER] call-answered received from physical socket of User: ${currentUserId}`);
        
        if (!activeCall || !callParticipants) {
            console.log('[SERVER] Drop answer: No active call metadata found.');
            return;
        }

        // Direct room routing removes socket matching errors
        io.to(callParticipants.callerId).emit('call-answered');
        console.log(`[SERVER] Forwarded call-answered directly to Caller Room: ${callParticipants.callerId}`);
    });

    // ---- WebRTC SIGNALING RELAY ----
    socket.on('offer', (data) => {
        if (!callParticipants) return;
        io.to(callParticipants.calleeId).emit('offer', data);
    });

    socket.on('answer', (data) => {
        if (!callParticipants) return;
        io.to(callParticipants.callerId).emit('answer', data);
    });

    socket.on('ice-candidate', (data) => {
        if (!callParticipants) return;
        const targetId = currentUserId === '1' ? '2' : '1';
        io.to(targetId).emit('ice-candidate', data);
    });

    // ---- REJECT / END ----
    const handleReset = () => {
        if (callParticipants) {
            io.to(callParticipants.callerId).emit('call-ended');
            io.to(callParticipants.calleeId).emit('call-ended');
        }
        activeCall = false;
        callParticipants = null;
    };

    socket.on('call-rejected', handleReset);
    socket.on('call-ended', handleReset);
    
    socket.on('disconnect', () => {
        if (currentUserId) {
            io.to(currentUserId === '1' ? '2' : '1').emit('user-status', { userId: currentUserId, online: false });
        }
        handleReset();
    });
});

server.listen(3000, () => console.log('[SERVER] Running on http://localhost:3000'));