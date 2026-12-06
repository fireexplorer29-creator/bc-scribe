// Private review records are separate from upstream posts. No scheduling.
const reasons=new Set(["settings unavailable","sensitive or ambiguous evidence","unsupported or mixed incident type","classification unavailable or unverified","public policy requires owner review","verified map unavailable","owner approval required"]);
export async function saveInitialReview({db,callId,reason,post}){
 if(!/^[1-9]\d*$/.test(callId)||!reasons.has(reason))throw Error("invalid review identity or reason");
 // Only accept the internal deterministic formatter's narrow projection.
 if(post&&(reason!=="owner approval required"||typeof post.text!=="string"||post.text.length>2000||typeof post.category!=="string"||!post.image||!["block","road"].includes(post.image.mode)||post.image.q!=null))throw Error("invalid review projection");
 await db.prepare("CREATE TABLE IF NOT EXISTS bc_initial_reviews(call_id TEXT PRIMARY KEY,created_at INTEGER NOT NULL,reason TEXT NOT NULL,category TEXT,text TEXT,image TEXT)").run();
 // Require active processing; never create a new draft after expiry.
 return db.prepare("INSERT INTO bc_initial_reviews(call_id,created_at,reason,category,text,image) SELECT call_id,?,?,?, ?,? FROM bc_initial_calls WHERE call_id=? AND state='processing' AND received_at+120000>? ON CONFLICT(call_id) DO NOTHING RETURNING call_id").bind(Date.now(),reason,post?.category??null,post?.text??null,post?JSON.stringify(post.image):null,callId,Date.now()).first();
}
