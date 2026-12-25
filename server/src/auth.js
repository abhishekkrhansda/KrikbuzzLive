import jwt from 'jsonwebtoken';
export const token=u=>jwt.sign({sub:u.id,name:u.name,role:u.role},process.env.JWT_SECRET,{expiresIn:'7d'});
export function auth(req,res,next){try{const h=req.headers.authorization;if(!h?.startsWith('Bearer '))return res.status(401).json({error:'Authentication required'});req.user=jwt.verify(h.slice(7),process.env.JWT_SECRET);next()}catch{res.status(401).json({error:'Invalid or expired session'})}}
export function admin(req,res,next){return req.user?.role==='admin'?next():res.status(403).json({error:'Admin access required'})}
