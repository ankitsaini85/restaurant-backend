let io;
function setIO(server) { io = server; }
function emitRoom(room,event,payload) { if (io) io.to(room).emit(event,payload); }
function emitKitchen(event,payload) { emitRoom('kitchen',event,payload); emitRoom('reception',event,payload); emitRoom('admin',event,payload); }
module.exports = {setIO,emitRoom,emitKitchen};
