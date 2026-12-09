const router = require('express').Router();
const {query} = require('../config/db');
const {emitRoom} = require('../services/realtime');
const {staffAuth,allowRoles} = require('../middleware/auth');

router.use(staffAuth,allowRoles('Waiter','Admin'));

router.get('/calls',async(req,res,next)=>{
  try{
    const result=await query(`SELECT TOP (100) w.RequestId,w.GroupId,w.TableId,w.Status,w.RequestedAt,w.AcceptedAt,
      g.GroupLabel,t.TableName,accepted.FullName AcceptedByName
      FROM dbo.WaiterCalls w
      JOIN dbo.DiningGroups g ON g.GroupId=w.GroupId
      JOIN dbo.RestaurantTables t ON t.TableId=w.TableId
      LEFT JOIN dbo.StaffUsers accepted ON accepted.StaffId=w.AcceptedByStaffId
      WHERE (w.Status='Pending' AND g.Status='Active')
         OR (w.Status='Accepted' AND w.RequestedAt>=DATEADD(HOUR,-24,SYSUTCDATETIME()))
      ORDER BY CASE WHEN w.Status='Pending' THEN 0 ELSE 1 END,w.RequestedAt DESC`);
    res.json(result.recordset);
  }catch(error){next(error)}
});

router.post('/calls/:id/accept',async(req,res,next)=>{
  try{
    const requestId=Number(req.params.id);
    if(!Number.isSafeInteger(requestId)||requestId<1)return res.status(400).json({message:'Invalid waiter request ID.'});
    const updated=await query(`UPDATE dbo.WaiterCalls
      SET Status='Accepted',AcceptedAt=SYSUTCDATETIME(),AcceptedByStaffId=@staffId
      OUTPUT INSERTED.RequestId,INSERTED.GroupId,INSERTED.TableId,
             INSERTED.Status,INSERTED.RequestedAt,INSERTED.AcceptedAt
      WHERE RequestId=@requestId AND Status='Pending'
        AND EXISTS (SELECT 1 FROM dbo.DiningGroups g WHERE g.GroupId=WaiterCalls.GroupId AND g.Status='Active')`,
    {requestId,staffId:req.user.StaffId});

    if(!updated.recordset.length){
      const current=await query(`SELECT w.RequestId,w.Status,w.GroupId,w.TableId,w.RequestedAt,w.AcceptedAt,
        g.GroupLabel,t.TableName,accepted.FullName AcceptedByName
        FROM dbo.WaiterCalls w
        JOIN dbo.DiningGroups g ON g.GroupId=w.GroupId
        JOIN dbo.RestaurantTables t ON t.TableId=w.TableId
        LEFT JOIN dbo.StaffUsers accepted ON accepted.StaffId=w.AcceptedByStaffId
        WHERE w.RequestId=@requestId`,{requestId});
      if(!current.recordset.length)return res.status(404).json({message:'Waiter request not found.'});
      if(current.recordset[0].Status==='Pending')return res.status(409).json({message:'This table group is no longer active.'});
      return res.status(409).json({message:'Another waiter has already accepted this request.',call:current.recordset[0]});
    }

    const details=await query(`SELECT w.RequestId,w.GroupId,w.TableId,w.Status,w.RequestedAt,w.AcceptedAt,
      g.GroupLabel,t.TableName,accepted.FullName AcceptedByName
      FROM dbo.WaiterCalls w
      JOIN dbo.DiningGroups g ON g.GroupId=w.GroupId
      JOIN dbo.RestaurantTables t ON t.TableId=w.TableId
      LEFT JOIN dbo.StaffUsers accepted ON accepted.StaffId=w.AcceptedByStaffId
      WHERE w.RequestId=@requestId`,{requestId});
    const call=details.recordset[0];
    emitRoom('waiter','waiter_call_updated',call);
    emitRoom(`group_${call.GroupId}`,'waiter_call_updated',call);
    res.json(call);
  }catch(error){next(error)}
});

module.exports=router;
