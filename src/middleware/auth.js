const jwt = require('jsonwebtoken');
const { query } = require('../config/db');
async function staffAuth(req,res,next) {
  try {
    const token = (req.headers.authorization || '').replace(/^Bearer\s+/i,'');
    if (!token) return res.status(401).json({message:'Authentication required'});
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    const result = await query(`SELECT u.StaffId,u.FullName,u.Username,u.RoleId,r.RoleName,u.TokenVersion FROM dbo.StaffUsers u JOIN dbo.Roles r ON r.RoleId=u.RoleId JOIN dbo.StaffSessions s ON s.SessionId=@sessionId AND s.StaffId=u.StaffId AND s.RevokedAt IS NULL AND s.ExpiresAt>SYSUTCDATETIME() WHERE u.StaffId=@id AND u.IsActive=1 AND u.IsDeleted=0`, {id:payload.staffId,sessionId:payload.sessionId});
    const user = result.recordset[0];
    if (!user || user.TokenVersion !== payload.tokenVersion) return res.status(401).json({message:'Session expired'});
    req.user = user; req.sessionId=payload.sessionId; next();
  } catch(e) { return res.status(401).json({message:'Invalid or expired token'}); }
}
function allowRoles(...roles) { return (req,res,next) => roles.includes(req.user?.RoleName) ? next() : res.status(403).json({message:'You do not have permission'}); }
module.exports = { staffAuth, allowRoles };
