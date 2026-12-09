const crypto = require('crypto');
const jwt = require('jsonwebtoken');
function sha256(value) { return crypto.createHash('sha256').update(value).digest('hex').toUpperCase(); }
function hashDeviceToken(token) { return sha256(`${process.env.DEVICE_TOKEN_PEPPER}:${token}`); }
function newDeviceToken() { return crypto.randomBytes(32).toString('hex'); }
function newQrSecret() { return crypto.randomBytes(24).toString('hex'); }
function signStaff(user, sessionId) { return jwt.sign({ staffId:user.StaffId, roleId:user.RoleId, role:user.RoleName, tokenVersion:user.TokenVersion, sessionId }, process.env.JWT_SECRET, { expiresIn:process.env.JWT_EXPIRES_IN || '12h' }); }
module.exports = { sha256, hashDeviceToken, newDeviceToken, newQrSecret, signStaff };
