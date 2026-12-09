require('dotenv').config();
const express=require('express');
const http=require('http');
const cors=require('cors');
const helmet=require('helmet');
const rateLimit=require('express-rate-limit');
const multer=require('multer');
const path=require('path');
const fs=require('fs');
const jwt=require('jsonwebtoken');
const {Server}=require('socket.io');
const {getPool,query,execProc,sql}=require('./config/db');
const {setIO}=require('./services/realtime');
const {hashDeviceToken}=require('./utils/security');
const {notFound,errorHandler}=require('./middleware/errors');
const authRoutes=require('./routes/auth');
const adminRoutes=require('./routes/admin');
const customerRoutes=require('./routes/customer');
const kitchenRoutes=require('./routes/kitchen');
const receptionRoutes=require('./routes/reception');
const waiterRoutes=require('./routes/waiter');
const app=express(); const server=http.createServer(app);
const origins=(process.env.CLIENT_ORIGIN||'http://localhost:5173').split(',').map(x=>x.trim());
const io=new Server(server,{cors:{origin:origins,credentials:true}});setIO(io);
app.use(helmet({crossOriginResourcePolicy:{policy:'cross-origin'}}));
app.use(cors({
    origin: (origin, cb) =>
        !origin || origins.includes(origin)
            ? cb(null, true)
            : cb(new Error('CORS origin not allowed')),
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"],
    allowedHeaders: ["Content-Type", "Authorization", "X-Requested-With"],
    optionsSuccessStatus: 204
}));
app.use(express.json({limit:'2mb'}));app.use(express.urlencoded({extended:true}));
app.use('/uploads',express.static(path.resolve(process.env.UPLOAD_DIR||'uploads')));
app.use('/api',rateLimit({windowMs:60*1000,limit:300,standardHeaders:true,legacyHeaders:false}));
app.get('/api/health',async(req,res)=>{try{await getPool();res.json({status:'ok',database:'connected',time:new Date().toISOString()});}catch(e){res.status(503).json({status:'error',database:'disconnected',message:e.message});}});
app.use('/api/auth',authRoutes);app.use('/api/admin',adminRoutes);app.use('/api/customer',customerRoutes);app.use('/api/kitchen',kitchenRoutes);app.use('/api/reception',receptionRoutes);app.use('/api/waiter',waiterRoutes);
const uploadDir=path.resolve(process.env.UPLOAD_DIR||'uploads');fs.mkdirSync(uploadDir,{recursive:true});
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:5*1024*1024},fileFilter:(req,file,cb)=>/^image\/(jpeg|png|webp)$/.test(file.mimetype)?cb(null,true):cb(new Error('Only JPG, PNG and WEBP images are allowed'))});
const {staffAuth,allowRoles}=require('./middleware/auth');
app.post('/api/admin/upload',staffAuth,allowRoles('Admin'),upload.single('image'),async(req,res,next)=>{
  try {
    if(!req.file)return res.status(400).json({message:'Image file required'});
    if(String(process.env.OBJECT_STORAGE||'0')==='1'){
      const {uploadImage}=require('./services/storage');
      const folder=['categories','dishes','accessories','branding'].includes(req.body.folder)?req.body.folder:'misc';
      const result=await uploadImage(req.file,folder);
      return res.status(201).json({path:result.url,url:result.url,key:result.key,filename:result.key});
    }
    const filename=`${Date.now()}-${require('crypto').randomBytes(5).toString('hex')}${path.extname(req.file.originalname).toLowerCase()}`;
    fs.writeFileSync(path.join(uploadDir,filename),req.file.buffer);
    return res.status(201).json({path:`/uploads/${filename}`,url:`/uploads/${filename}`,filename});
  } catch(e){next(e)}
});
// Socket authorization: customer rooms are derived from a validated device token; staff rooms from JWT role.
io.use(async(socket,next)=>{try{const token=socket.handshake.auth?.token;const deviceToken=socket.handshake.auth?.deviceToken;if(deviceToken){const d=await query(`SELECT d.GroupId,d.SessionId,d.TableId,g.Status GroupStatus FROM dbo.DeviceSessions d JOIN dbo.DiningGroups g ON g.GroupId=d.GroupId WHERE d.TokenHash=@hash AND d.RevokedAt IS NULL`,{hash:hashDeviceToken(deviceToken)});if(!d.recordset[0])return next(new Error('Invalid customer device token'));socket.data.customer=d.recordset[0];return next();}if(token){const p=jwt.verify(token,process.env.JWT_SECRET);const u=await query(`SELECT u.StaffId,u.TokenVersion,r.RoleName FROM dbo.StaffUsers u JOIN dbo.Roles r ON r.RoleId=u.RoleId JOIN dbo.StaffSessions s ON s.SessionId=@sessionId AND s.StaffId=u.StaffId AND s.RevokedAt IS NULL AND s.ExpiresAt>SYSUTCDATETIME() WHERE u.StaffId=@id AND u.IsActive=1 AND u.IsDeleted=0`,{id:p.staffId,sessionId:p.sessionId});if(!u.recordset[0]||u.recordset[0].TokenVersion!==p.tokenVersion)return next(new Error('Invalid staff session'));socket.data.staff=u.recordset[0];return next();}next(new Error('Socket authentication required'));}catch(e){next(new Error('Socket authentication failed'));}});
io.on('connection',socket=>{if(socket.data.customer){const g=socket.data.customer.GroupId;socket.join(`group_${g}`);socket.join(`table_${socket.data.customer.TableId}`);socket.join('customer_menu');}else{const role=socket.data.staff.RoleName.toLowerCase();socket.join(role);if(role==='admin')socket.join('admin');if(role==='kitchen')socket.join('kitchen');if(role==='reception')socket.join('reception');}});
app.use(notFound);app.use(errorHandler);
// Housekeeping: close only idle empty groups/sessions. SQL procedure protects groups with orders.
setInterval(async()=>{try{const setting=await query(`SELECT ISNULL(IdleGroupMinutes,15) IdleGroupMinutes FROM dbo.RestaurantSettings WHERE SettingsId=1`);const idle=Number(setting.recordset?.[0]?.IdleGroupMinutes||15);const r=await execProc('dbo.usp_CloseAbandonedSessions',{IdleMinutes:{type:sql.Int,value:idle}});for(const row of r.recordset||[]){io.to('reception').emit('table_status_changed',row);io.to('admin').emit('table_status_changed',row);}}catch(e){console.error('Session cleanup failed:',e.message);}},5*60*1000).unref();
const PORT=Number(process.env.PORT||5000);
getPool().then(()=>server.listen(PORT,()=>console.log(`Restaurant API listening on ${PORT}`))).catch(e=>{console.error('Database connection failed:',e.message);process.exit(1);});
