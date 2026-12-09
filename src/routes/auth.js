const router = require('express').Router();
const bcrypt = require('bcryptjs');
const {randomUUID} = require('crypto');
const jwt = require('jsonwebtoken');
const {query} = require('../config/db');
const {signStaff} = require('../utils/security');
const {staffAuth,allowRoles} = require('../middleware/auth');
router.post('/login', async(req,res,next)=>{try{
 const {username,password}=req.body||{}; if(!username||!password) return res.status(400).json({message:'Username and password are required'});
 const r=await query(`SELECT u.StaffId,u.FullName,u.Username,u.PasswordHash,u.RoleId,u.TokenVersion,ro.RoleName FROM dbo.StaffUsers u JOIN dbo.Roles ro ON ro.RoleId=u.RoleId WHERE u.Username=@username AND u.IsActive=1 AND u.IsDeleted=0`,{username});
 const u=r.recordset[0]; if(!u||!(await bcrypt.compare(password,u.PasswordHash))) return res.status(401).json({message:'Invalid username or password'});
 const sessionId=randomUUID(),token=signStaff(u,sessionId),claims=jwt.decode(token);
 await query(`INSERT dbo.StaffSessions(SessionId,StaffId,ExpiresAt) VALUES(@sessionId,@staffId,@expiresAt)`,{sessionId,staffId:u.StaffId,expiresAt:new Date(claims.exp*1000)});
 delete u.PasswordHash; res.json({token,user:{staffId:u.StaffId,name:u.FullName,username:u.Username,role:u.RoleName,roleId:u.RoleId}});
}catch(e){next(e)}});
router.get('/me',staffAuth,(req,res)=>res.json({user:req.user}));
router.post('/logout',staffAuth,async(req,res,next)=>{try{await query(`UPDATE dbo.StaffSessions SET RevokedAt=SYSUTCDATETIME() WHERE SessionId=@sessionId AND StaffId=@id AND RevokedAt IS NULL`,{sessionId:req.sessionId,id:req.user.StaffId});res.json({message:'Logged out'});}catch(e){next(e)}});
router.post('/staff',staffAuth,allowRoles('Admin'),async(req,res,next)=>{try{
 const {fullName,username,password,roleName,roleId}=req.body||{};
 const allowedRoles=['Admin','Kitchen','Reception','Waiter'];
 let roleResult;
 if(roleName){
  if(!allowedRoles.includes(String(roleName)))return res.status(400).json({message:'Invalid staff role.'});
  roleResult=await query(`SELECT RoleId FROM dbo.Roles WHERE RoleName=@roleName`,{roleName:String(roleName)});
 }else{
  if(![1,2,3].includes(Number(roleId)))return res.status(400).json({message:'Invalid staff role.'});
  roleResult=await query(`SELECT RoleId FROM dbo.Roles WHERE RoleId=@roleId`,{roleId:Number(roleId)});
 }
 if(!fullName||!username||!password||!roleResult.recordset.length)return res.status(400).json({message:'Full name, username, password, and an installed staff role are required.'});
 const hash=await bcrypt.hash(password,12);
 const r=await query(`INSERT dbo.StaffUsers(FullName,Username,PasswordHash,RoleId) OUTPUT INSERTED.StaffId VALUES(@name,@username,@hash,@role)`,{name:fullName,username,hash,role:roleResult.recordset[0].RoleId});
 res.status(201).json({staffId:r.recordset[0].StaffId});
}catch(e){next(e)}});
module.exports=router;
