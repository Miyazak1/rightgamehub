import {isQQArticleFileId,isQQArticleFilename,isQQArticleSize,QQ_ARTICLE_CHUNK_BYTES,QQ_PRIVATE_ARTICLE_DOWNLOAD} from '../../../shared/qq-article-file-contract.mjs';
import {QQ_PRIVATE_SCOPE} from '../../../shared/qq-capability-access.mjs';
import http from 'node:http';
import {timingSafeEqual,randomUUID} from 'node:crypto';
import {WebSocketServer,WebSocket} from 'ws';
const error=(code,notSent=false)=>Object.assign(new Error(code),{code,notSent});
export class OneBotGateway {
  constructor(config,{receive,log=()=>{},actionTimeoutMs=10000}={}){
    this.config=config;this.receive=receive;this.log=log;this.timeout=actionTimeoutMs;this.socket=null;this.pending=new Map();this.stopping=false;
  }
  connected(){return !this.stopping&&this.socket?.readyState===WebSocket.OPEN;}
  async start({port=this.config.port}={}){
    this.server=http.createServer((req,res)=>{
      res.writeHead(req.url==='/health'?200:404,{'Content-Type':'application/json','Cache-Control':'no-store'});
      res.end(JSON.stringify(req.url==='/health'?{service:'mooyu-qq-local',connected:this.connected()}:{}));
    });
    this.wss=new WebSocketServer({noServer:true,maxPayload:16384,perMessageDeflate:false});
    this.server.on('upgrade',(req,socket,head)=>{
      const actual=Buffer.from(req.headers.authorization??''),expected=Buffer.from('Bearer '+this.config.accessToken);
      if(this.stopping||req.url!=='/onebot/v11'||actual.length!==expected.length||!timingSafeEqual(actual,expected)
        ||String(req.headers['x-self-id']??'')!==this.config.botId||this.connected()){
        socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');return;
      }
      this.wss.handleUpgrade(req,socket,head,ws=>this.wss.emit('connection',ws));
    });
    this.wss.on('connection',socket=>{
      this.socket=socket;let alive=true,inflight=0;
      const timer=setInterval(()=>{if(!alive){socket.terminate();return;}alive=false;socket.ping();},15000);timer.unref();
      socket.on('pong',()=>{alive=true;});
      socket.on('close',()=>{clearInterval(timer);if(this.socket===socket)this.socket=null;
        for(const [echo,item]of this.pending)if(item.socket===socket){clearTimeout(item.timer);this.pending.delete(echo);item.reject(error('QQ_DELIVERY_UNCERTAIN'));}
        this.log({event:'gateway-disconnected'});
      });
      socket.on('error',()=>this.log({event:'gateway-error',code:'QQ_SOCKET_ERROR'}));
      socket.on('message',(bytes,binary)=>{
        if(binary||this.stopping)return;
        let value;try{value=JSON.parse(bytes.toString('utf8'));}catch{socket.close(1008,'invalid JSON');return;}
        if(!value||typeof value!=='object'||Array.isArray(value))return;
        if(Object.hasOwn(value,'echo')){
          const item=this.pending.get(value.echo);if(!item||item.socket!==socket)return;
          const ok=value.status==='ok'&&value.retcode===0;
          if(ok&&item.onChunk&&value.stream==='stream-action'&&value.data?.type==='stream'){
            try{item.onChunk(value.data);}catch(cause){
              clearTimeout(item.timer);this.pending.delete(value.echo);item.reject(cause);
            }
            return;
          }
          clearTimeout(item.timer);this.pending.delete(value.echo);
          const result=ok?item.read(value.data):null;
          if(result!==null)item.resolve(result);
          else item.reject(error(item.rejection));
          return;
        }
        if(inflight>=16){socket.close(1013,'inbox busy');return;}
        inflight++;
        Promise.resolve().then(()=>this.receive(value)).catch(()=>{
          this.log({event:'admission-failed',code:'QQ_INBOX_UNAVAILABLE'});socket.close(1011,'inbox unavailable');
        }).finally(()=>{inflight--;});
      });
      this.log({event:'gateway-connected'});
    });
    await new Promise((resolve,reject)=>{this.server.once('error',reject);this.server.listen(port,this.config.listenHost??'127.0.0.1',resolve);});
    return this.server.address();
  }
  async send(row){
    const privateChat=row.origin_group_id===QQ_PRIVATE_SCOPE;
    const message=[{type:'reply',data:{id:row.reply_to_message_id??row.message_id}},...(!privateChat?[{type:'at',data:{qq:row.user_id}}]:[]),{type:'text',data:{text:' '+row.reply}},...(row.image_data?[{type:'image',data:{file:'base64://'+Buffer.from(row.image_data).toString('base64')}}]:[])];
    return this.request(privateChat?'send_private_msg':'send_group_msg',privateChat?{user_id:Number(row.user_id),message}:{group_id:Number(row.origin_group_id??this.config.groupId),message},
      data=>Number.isSafeInteger(data?.message_id)?String(data.message_id):null,
      'QQ_GATEWAY_SEND_REJECTED',row.image_data?Math.max(60000,this.timeout):this.timeout);
  }
  async downloadPrivateArticle({userId,fileId,filename,size}){
    if(!isQQArticleSize(size)||!isQQArticleFileId(fileId)||!isQQArticleFilename(filename))
      throw error('QQ_ARTICLE_PRIVATE_FILE_INVALID');
    const bytes=Buffer.alloc(size);
    let offset=0,index=0,started=false;
    const onChunk=frame=>{
      if(!started&&frame.data_type==='file_info'&&frame.file_name===filename&&frame.file_size===size){
        started=true;
        return;
      }
      const expected=Math.min(QQ_ARTICLE_CHUNK_BYTES,size-offset);
      if(!started||frame.data_type!=='file_chunk'||frame.index!==index||!expected||frame.size!==expected
        ||typeof frame.data!=='string'||frame.data.length!==4*Math.ceil(expected/3)||!/^[A-Za-z0-9+/]+={0,2}$/u.test(frame.data))
        throw error('QQ_ARTICLE_PRIVATE_STREAM_INVALID');
      const chunk=Buffer.from(frame.data,'base64');
      try{
        if(chunk.length!==expected||chunk.toString('base64')!==frame.data)throw error('QQ_ARTICLE_PRIVATE_STREAM_INVALID');
        chunk.copy(bytes,offset);
        offset+=chunk.length;
        index++;
      }finally{chunk.fill(0);}
    };
    try{
      await this.request(QQ_PRIVATE_ARTICLE_DOWNLOAD,{user_id:userId,file_id:fileId,filename,size},
        data=>data?.type==='response'&&data.data_type==='file_complete'&&offset===size
          &&data.total_bytes===size&&data.total_chunks===index?true:null,
        'QQ_ARTICLE_PRIVATE_DOWNLOAD_REJECTED',40000,onChunk);
      return bytes;
    }catch(cause){
      bytes.fill(0);
      throw cause;
    }
  }
  async getGroupFileUrl({groupId,fileId}){
    return this.request('get_group_file_url',{group_id:String(groupId),file_id:fileId},
      data=>typeof data?.url==='string'&&data.url.length<=4096?data.url:null,'QQ_GATEWAY_FILE_LINK_REJECTED');
  }
  async request(action,params,read,rejection,timeout=this.timeout,onChunk){
    if(!this.connected())throw error('QQ_GATEWAY_OFFLINE',true);
    const socket=this.socket,echo=randomUUID();
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{this.pending.delete(echo);reject(error('QQ_DELIVERY_UNCERTAIN'));},timeout);timer.unref();
      this.pending.set(echo,{socket,timer,resolve,reject,read,rejection,onChunk});
      try{socket.send(JSON.stringify({action,params,echo}),err=>{
        if(err){clearTimeout(timer);this.pending.delete(echo);reject(error('QQ_DELIVERY_UNCERTAIN'));}
      });}catch{clearTimeout(timer);this.pending.delete(echo);reject(error('QQ_DELIVERY_UNCERTAIN'));}
    });
  }
  async stop(){
    this.stopping=true;
    for(const item of this.pending.values()){clearTimeout(item.timer);item.reject(error('QQ_DELIVERY_UNCERTAIN'));}this.pending.clear();
    for(const socket of this.wss?.clients??[])socket.terminate();
    await new Promise(resolve=>this.wss?this.wss.close(resolve):resolve());
    await new Promise(resolve=>this.server?this.server.close(resolve):resolve());
  }
}
