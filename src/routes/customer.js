const router=require('express').Router();
const {query,execProc,sql}=require('../config/db');
const {hashDeviceToken,newDeviceToken}=require('../utils/security');
const {emitRoom,emitKitchen}=require('../services/realtime');
function statusRow(r){return r.recordset?.[0]||{};}
router.get('/menu',async(req,res,next)=>{try{
 const r=await query(`SELECT c.CategoryId,c.Name CategoryName,c.ImagePath CategoryImage,c.DisplayOrder CategoryOrder,i.ItemId,i.Name,i.Description,i.Price,i.ImagePath,i.IsVeg,i.PrepMinutes,i.IsAvailable,i.DisplayOrder ItemOrder FROM dbo.MenuCategories c LEFT JOIN dbo.MenuItems i ON i.CategoryId=c.CategoryId AND i.IsDeleted=0 WHERE c.IsEnabled=1 AND c.IsDeleted=0 ORDER BY c.DisplayOrder,i.DisplayOrder`);
 const sizes=await query(`SELECT s.SizeId sizeId,s.ItemId itemId,s.SizeName sizeName,s.Price price,s.DisplayOrder displayOrder,s.IsAvailable isAvailable FROM dbo.MenuItemSizes s JOIN dbo.MenuItems i ON i.ItemId=s.ItemId WHERE i.IsAvailable=1 AND i.IsDeleted=0 ORDER BY s.DisplayOrder`);
 const accessories=await query(`SELECT AccessoryId,Name,Description,Price,ImagePath,IsAvailable,DisplayOrder FROM dbo.Accessories WHERE IsDeleted=0 AND IsAvailable=1 ORDER BY DisplayOrder,Name`);
 const offers=await query(`SELECT OfferId,Name,Description,DiscountType,DiscountValue,MinimumSubtotal,StartsAt,EndsAt FROM dbo.Offers WHERE IsActive=1 AND (StartsAt IS NULL OR StartsAt<=SYSUTCDATETIME()) AND (EndsAt IS NULL OR EndsAt>SYSUTCDATETIME()) ORDER BY MinimumSubtotal,OfferId`);
 const settings=await query(`SELECT WaterBottlePrice FROM dbo.RestaurantSettings WHERE SettingsId=1`);
 const map=new Map();for(const x of r.recordset){if(!map.has(x.CategoryId))map.set(x.CategoryId,{categoryId:x.CategoryId,name:x.CategoryName,imagePath:x.CategoryImage,items:[]});if(x.ItemId){const itemSizes=sizes.recordset.filter(z=>z.itemId===x.ItemId);const availableSizes=itemSizes.filter(z=>z.isAvailable);map.get(x.CategoryId).items.push({itemId:x.ItemId,name:x.Name,description:x.Description,price:x.Price,imagePath:x.ImagePath,isVeg:x.IsVeg,prepMinutes:x.PrepMinutes,isAvailable:x.IsAvailable&&(itemSizes.length===0||availableSizes.length>0),sizes:availableSizes});}}
 res.json({categories:[...map.values()],accessories:accessories.recordset,offers:offers.recordset,waterBottlePrice:settings.recordset[0]?.WaterBottlePrice??20});
 }catch(e){next(e)}});
router.post('/scan',async(req,res,next)=>{try{const {tableCode,qrSecret}=req.body;const token=newDeviceToken();const r=await execProc('dbo.usp_ScanTable',{TableCode:{type:sql.VarChar(20),value:tableCode},QrSecret:{type:sql.VarChar(64),value:qrSecret},PinPepper:{type:sql.NVarChar(200),value:process.env.PIN_PEPPER},NewTokenHash:{type:sql.Char(64),value:hashDeviceToken(token)}});const row=statusRow(r);if(row.Status!=='OK')return res.status(400).json(row);res.json({ ...row,deviceToken:token,groups:r.recordsets?.[1]||[] });}catch(e){next(e)}});
router.post('/join',async(req,res,next)=>{try{const {tableCode,qrSecret,pin}=req.body;const token=newDeviceToken();const r=await execProc('dbo.usp_JoinGroup',{TableCode:{type:sql.VarChar(20),value:tableCode},QrSecret:{type:sql.VarChar(64),value:qrSecret},Pin:{type:sql.Char(4),value:String(pin||'')},ClientKey:{type:sql.VarChar(100),value:`${req.ip}:${req.get('user-agent')||'device'}`.slice(0,100)},PinPepper:{type:sql.NVarChar(200),value:process.env.PIN_PEPPER},NewTokenHash:{type:sql.Char(64),value:hashDeviceToken(token)}});const row=statusRow(r);if(row.Status!=='OK')return res.status(400).json(row);res.json({...row,deviceToken:token});}catch(e){next(e)}});
router.post('/new-group',async(req,res,next)=>{try{const {tableCode,qrSecret}=req.body;const token=newDeviceToken();const r=await execProc('dbo.usp_CreateAdditionalGroup',{TableCode:{type:sql.VarChar(20),value:tableCode},QrSecret:{type:sql.VarChar(64),value:qrSecret},PinPepper:{type:sql.NVarChar(200),value:process.env.PIN_PEPPER},NewTokenHash:{type:sql.Char(64),value:hashDeviceToken(token)}});const row=statusRow(r);if(row.Status!=='OK')return res.status(400).json(row);res.json({...row,deviceToken:token});}catch(e){next(e)}});
async function customerContext(req,res,next){try{const raw=req.headers['x-device-token'];if(!raw)return res.status(401).json({message:'Device token required'});const r=await execProc('dbo.usp_ValidateDevice',{TokenHash:{type:sql.Char(64),value:hashDeviceToken(raw)}});const d=statusRow(r);if(d.Status!=='OK')return res.status(401).json({message:'Invalid device token'});req.device={...d,tokenHash:hashDeviceToken(raw)};next();}catch(e){next(e)}}
router.get('/group',customerContext,async(req,res,next)=>{try{const g=req.device.GroupId;const r=await query(`SELECT g.GroupId,g.GroupLabel,g.Status,g.OpenedAt,g.ClosedAt,t.TableName,o.OrderId,o.OrderNumber,o.Status OrderStatus,o.Subtotal,o.CreatedAt,o.ExpectedReadyAt,oi.ItemNameSnapshot,oi.SizeNameSnapshot,oi.Quantity,oi.LineTotal,oi.Notes FROM dbo.DiningGroups g JOIN dbo.RestaurantTables t ON t.TableId=g.TableId LEFT JOIN dbo.Orders o ON o.GroupId=g.GroupId LEFT JOIN dbo.OrderItems oi ON oi.OrderId=o.OrderId WHERE g.GroupId=@g ORDER BY o.CreatedAt DESC,oi.OrderItemId`,{g});res.json(r.recordset);}catch(e){next(e)}});
router.get('/service-requests',customerContext,async(req,res,next)=>{try{const r=await query(`SELECT RequestId,RequestType,ItemNameSnapshot,Details,Quantity,UnitPriceSnapshot,IsBillable,Status,CreatedAt,AcceptedAt FROM dbo.ReceptionServiceRequests WHERE GroupId=@groupId ORDER BY CreatedAt DESC`,{groupId:req.device.GroupId});res.json(r.recordset);}catch(e){next(e)}});
router.get('/waiter-calls',customerContext,async(req,res,next)=>{try{const r=await query(`SELECT TOP (20) w.RequestId,w.Status,w.RequestedAt,w.AcceptedAt,accepted.FullName AcceptedByName FROM dbo.WaiterCalls w LEFT JOIN dbo.StaffUsers accepted ON accepted.StaffId=w.AcceptedByStaffId WHERE w.GroupId=@groupId ORDER BY w.RequestedAt DESC`,{groupId:req.device.GroupId});res.json(r.recordset);}catch(e){next(e)}});
router.post('/waiter-calls',customerContext,async(req,res,next)=>{try{
 const group=await query(`SELECT g.GroupId,g.TableId,t.TableName,g.GroupLabel FROM dbo.DiningGroups g JOIN dbo.RestaurantTables t ON t.TableId=g.TableId WHERE g.GroupId=@groupId AND g.Status='Active'`,{groupId:req.device.GroupId});
 if(!group.recordset.length)return res.status(409).json({message:'This table group is no longer active.'});
 const existing=await query(`SELECT TOP (1) w.RequestId,w.GroupId,w.TableId,w.Status,w.RequestedAt,w.AcceptedAt,g.GroupLabel,t.TableName FROM dbo.WaiterCalls w JOIN dbo.DiningGroups g ON g.GroupId=w.GroupId JOIN dbo.RestaurantTables t ON t.TableId=w.TableId WHERE w.GroupId=@groupId AND w.Status='Pending'`,{groupId:req.device.GroupId});
 if(existing.recordset.length)return res.json(existing.recordset[0]);
 let created;
 try{
  created=await query(`INSERT dbo.WaiterCalls(GroupId,TableId) OUTPUT INSERTED.RequestId,INSERTED.GroupId,INSERTED.TableId,INSERTED.Status,INSERTED.RequestedAt,INSERTED.AcceptedAt VALUES(@groupId,@tableId)`,{groupId:group.recordset[0].GroupId,tableId:group.recordset[0].TableId});
 }catch(error){
  if(error.number!==2601&&error.number!==2627)throw error;
  const pending=await query(`SELECT TOP (1) w.RequestId,w.GroupId,w.TableId,w.Status,w.RequestedAt,w.AcceptedAt,g.GroupLabel,t.TableName FROM dbo.WaiterCalls w JOIN dbo.DiningGroups g ON g.GroupId=w.GroupId JOIN dbo.RestaurantTables t ON t.TableId=w.TableId WHERE w.GroupId=@groupId AND w.Status='Pending'`,{groupId:req.device.GroupId});
  if(!pending.recordset.length)throw error;
  return res.json(pending.recordset[0]);
 }
 const result=await query(`SELECT w.RequestId,w.GroupId,w.TableId,w.Status,w.RequestedAt,w.AcceptedAt,g.GroupLabel,t.TableName FROM dbo.WaiterCalls w JOIN dbo.DiningGroups g ON g.GroupId=w.GroupId JOIN dbo.RestaurantTables t ON t.TableId=w.TableId WHERE w.RequestId=@id`,{id:created.recordset[0].RequestId});
 const call=result.recordset[0];
 emitRoom('waiter','waiter_call_created',call);
 res.status(201).json(call);
}catch(e){next(e)}});
router.post('/service-requests',customerContext,async(req,res,next)=>{try{
 const type=String(req.body.type||'');
 let itemName,details,quantity,unitPrice,isBillable;
 if(type==='Water'){
  quantity=Number(req.body.quantity);
  const temperature=String(req.body.temperature||'');
  if(!Number.isInteger(quantity)||quantity<1||quantity>10||!['Chilled','Normal'].includes(temperature))return res.status(400).json({message:'Choose 1–10 water bottles and a valid temperature.'});
  const settings=await query(`SELECT WaterBottlePrice FROM dbo.RestaurantSettings WHERE SettingsId=1`);
  unitPrice=Number(settings.recordset[0]?.WaterBottlePrice);
  if(!Number.isFinite(unitPrice)||unitPrice<0)return res.status(500).json({message:'Water bottle price is not configured.'});
  itemName='Water bottle';
  details=temperature;
  isBillable=true;
 }else if(type==='Additional'){
  const allowed=new Set(['Plates','Bowls','Spoons','Forks','Glasses','Tissues']);
  const items=Array.isArray(req.body.items)?req.body.items:[];
  const lines=items.filter(item=>allowed.has(item?.name)&&Number.isInteger(Number(item.quantity))&&Number(item.quantity)>=1&&Number(item.quantity)<=20);
  const note=String(req.body.note||'').trim();
  if(note.length>160)return res.status(400).json({message:'Special request notes must be 160 characters or fewer.'});
  if(!lines.length&&!note)return res.status(400).json({message:'Choose service items or add a note.'});
  itemName='Special request';
  details=[...lines.map(item=>`${Number(item.quantity)} × ${item.name}`),...(note?[`Note: ${note}`]:[])].join('; ').slice(0,500);
  quantity=1;
  unitPrice=0;
  isBillable=false;
 }else return res.status(400).json({message:'Unsupported service request type.'});

 const r=await execProc('dbo.usp_CreateReceptionServiceRequest',{
  GroupId:{type:sql.BigInt,value:req.device.GroupId},
  RequestType:{type:sql.VarChar(12),value:type},
  ItemName:{type:sql.NVarChar(120),value:itemName},
  Details:{type:sql.NVarChar(500),value:details||null},
  Quantity:{type:sql.Int,value:quantity},
  UnitPrice:{type:sql.Decimal(10,2),value:unitPrice},
  IsBillable:{type:sql.Bit,value:isBillable}
 });
 const row=statusRow(r);
 if(row.Status!=='OK')return res.status(400).json(row);
 emitRoom('reception','reception_service_request',row);
 emitRoom(`group_${req.device.GroupId}`,'service_request_updated',row);
 res.status(201).json(row);
}catch(e){next(e)}});
router.post('/orders',customerContext,async(req,res,next)=>{try{const {items,specialInstructions,idempotencyKey}=req.body;if(!Array.isArray(items)||!idempotencyKey)return res.status(400).json({message:'items and idempotencyKey required'});const r=await execProc('dbo.usp_PlaceOrder',{TokenHash:{type:sql.Char(64),value:req.device.tokenHash},ItemsJson:{type:sql.NVarChar(sql.MAX),value:JSON.stringify(items)},IdempotencyKey:{type:sql.VarChar(64),value:idempotencyKey},SpecialInstructions:{type:sql.NVarChar(500),value:specialInstructions||null}});const row=statusRow(r);if(row.Status!=='OK')return res.status(400).json(row);const order=r.recordsets?.[1]?.[0]||{};emitRoom(`group_${req.device.GroupId}`,'group_order_updated',{groupId:req.device.GroupId,order});emitKitchen('new_order',{groupId:req.device.GroupId,order});res.status(201).json({result:row,order,items:r.recordsets?.[2]||[]});}catch(e){next(e)}});
router.get('/bill',customerContext,async(req,res,next)=>{try{const r=await query(`SELECT b.BillId,b.BillNumber,b.Subtotal,b.TaxPercent,b.TaxAmount,b.DiscountAmount,b.GrandTotal,b.PaymentStatus,b.GeneratedAt,bi.ItemNameSnapshot,bi.SizeNameSnapshot,bi.Quantity,bi.UnitPriceSnapshot,bi.LineTotal FROM dbo.Bills b LEFT JOIN dbo.BillItems bi ON bi.BillId=b.BillId WHERE b.GroupId=@g ORDER BY bi.BillItemId`,{g:req.device.GroupId});res.json(r.recordset);}catch(e){next(e)}});
router.post('/upi-reference',customerContext,async(req,res,next)=>{try{const r=await execProc('dbo.usp_SubmitUpiReference',{TokenHash:{type:sql.Char(64),value:req.device.tokenHash},UpiRef:{type:sql.NVarChar(60),value:req.body.upiReference},IdempotencyKey:{type:sql.VarChar(64),value:req.body.idempotencyKey}});const row=statusRow(r);if(row.Status==='OK')emitRoom('reception','payment_pending',row);res.json(row);}catch(e){next(e)}});
module.exports=router;
