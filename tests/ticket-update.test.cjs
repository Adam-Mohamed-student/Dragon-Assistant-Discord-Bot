const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { Collection, ChannelType, OverwriteType, PermissionsBitField } = require('discord.js');
const { ticketName, sanitizeName } = require('../utils/ticketNaming');

function load(relative, mocks = {}) {
    const filename = path.resolve(__dirname, '..', relative);
    const requireReal = createRequire(filename);
    const module = {exports:{}};
    vm.runInNewContext(fs.readFileSync(filename,'utf8'), {
        module, exports:module.exports, __dirname:path.dirname(filename), __filename:filename,
        require: name=>Object.hasOwn(mocks,name)?mocks[name]:requireReal(name),
        console, Buffer, setTimeout, clearTimeout,
        process:{env:{CUSTOMER_ROLE_ID:'900000000000000001'}}
    },{filename});
    return module.exports;
}
function fixture() {
    const disk=new Map();let writeFailure=false;let logFailure=false;let readFailure=false;
    const memFs={ existsSync:p=>disk.has(p), readFileSync:p=>disk.get(p),mkdirSync:()=>{},
        writeFileSync:(p,s)=>{if(writeFailure)throw new Error('read only');disk.set(p,s);},
        renameSync:(a,b)=>{disk.set(b,disk.get(a));disk.delete(a);} };
    const config={ticketCategory:'50',buyTicketCategory:'51',ticketLogChannel:'60',buyTicketLogChannel:'61',ticketSupportRoles:[],ticketStaffRoles:[],staffRoles:[]};
    const posts=[];const roleAdds=[];const creates=[];let position=1;let manageRoles=true;let ownerGone=false;let lockFailure=false;
    const bot={id:'999',permissions:{has:()=>manageRoles},roles:{highest:{comparePositionTo:()=>position}}};
    const owner={id:'222',permissions:new PermissionsBitField(),roles:{cache:new Collection(),add:async id=>{roleAdds.push(id);owner.roles.cache.set(id,{});}}};
    const role={id:'900000000000000001',managed:false};
    const guild={id:'111',name:'test',roles:{cache:new Collection(),fetch:async()=>role},
        channels:{cache:new Collection()},members:{me:bot,fetch:async()=>{if(ownerGone)throw Object.assign(new Error('Unknown Member'),{code:10007});return owner;},fetchMe:async()=>bot}};
    owner.guild=guild;
    guild.roles.cache.set('700',{id:'700',name:'Old Ticket Staff'});
    guild.roles.cache.set('701',{id:'701',name:'New Ticket Staff'});
    const client={user:bot,users:{fetch:async id=>({id,tag:'buyer',toString:()=>`<@${id}>`})}};
    guild.client=client;
    for(const id of ['50','51'])guild.channels.cache.set(id,{id,type:ChannelType.GuildCategory});
    for(const id of ['60','61'])guild.channels.cache.set(id,{id,isTextBased:()=>true,toString:()=>`<#${id}>`,send:async payload=>{if(logFailure)throw new Error('No Send Messages');posts.push({id,payload});return {id:'800'+posts.length};}});
    let sequence=300;
    guild.channels.create=async opts=>{
        creates.push(opts);const id=String(++sequence);
        const ownerOverwrite={id:owner.id,type:OverwriteType.Member,deny:new PermissionsBitField()};
        const c={id,name:opts.name,type:ChannelType.GuildText,topic:opts.topic,guild,client,createdTimestamp:Date.now(),
            permissionOverwrites:{cache:new Collection([[owner.id,ownerOverwrite]]),edit:async memberId=>{if(lockFailure)throw new Error('No Manage Channels');const overwrite=c.permissionOverwrites.cache.get(memberId);overwrite.deny=new PermissionsBitField(PermissionsBitField.Flags.ViewChannel,PermissionsBitField.Flags.SendMessages);}},
            send:async()=>({id:`message-${id}-${Date.now()}`}),messages:{fetch:async()=>{if(readFailure)throw new Error('No Read Message History');return new Collection();}},toString:()=>`<#${id}>`};
        guild.channels.cache.set(id,c);return c;
    };
    const mocks={fs:memFs,'./serverConfig':{getServerConfig:()=>config},'./permissions':{isStaff:m=>Boolean(m.staff)},
        'discord-html-transcripts':{generateFromMessages:async()=>Buffer.from('<html>transcript</html>'),ExportReturnType:{Buffer:0}},
        './transcriptServer':{publishTranscript:async()=>null}};
    const makeTickets=()=>load('utils/ticketManager.js',mocks);
    let tickets=makeTickets();
    const makeCompleter=t=>load('utils/ticketCompletion.js',{'./ticketManager':t});
    const staff={id:'444',staff:true,guild,user:{id:'444',tag:'staff'},permissions:new PermissionsBitField(),roles:{cache:new Collection()}};
    const member={id:owner.id,guild,user:{tag:'buyer',displayAvatarURL:()=> 'https://example.org/avatar.png'},toString:()=>`<@${owner.id}>`};
    return {guild,staff,member,posts,roleAdds,creates,owner,role,config,disk,makeTickets,makeCompleter,
        get tickets(){return tickets;},reload:()=>tickets=makeTickets(),
        open:(type='purchase',value='Discord Nitro')=>tickets.createTicket(member,type,[{name:type==='support'?'Subject':'Product',value}]),
        failWrite:v=>writeFailure=v,failLog:v=>logFailure=v,failRead:v=>readFailure=v,
        position:v=>position=v,manageRoles:v=>manageRoles=v,ownerGone:v=>ownerGone=v,failLock:v=>lockFailure=v};
}

test('automatic names use product/subject, sanitize punctuation, preserve Unicode and cap length',()=>{
    assert.equal(ticketName({key:'purchase',channelPrefix:'buy'},[{name:'Product',value:'Discord Nitro!'}],1),'discord-nitro-0001');
    assert.equal(ticketName({key:'support',channelPrefix:'support'},[{name:'Subject',value:'Payment Problem'}],2),'payment-problem-0002');
    assert.equal(ticketName({key:'replacement',channelPrefix:'replace'},[{name:'Product',value:'Spotify'}],3),'spotify-0003');
    assert.equal(sanitizeName('مشكلة دفع'),'مشكلة-دفع');assert.equal(sanitizeName('订单 问题'),'订单-问题');
    assert.equal(ticketName({key:'purchase',channelPrefix:'buy'},[{name:'Product',value:'!!!'}],1),'buy-0001');
    const long=ticketName({key:'purchase',channelPrefix:'buy'},[{name:'Product',value:'a'.repeat(500)}],12345);
    assert.equal(long.length,100);assert(long.endsWith('-12345'));
});

test('concurrent ticket creation assigns distinct numbers and saves routing metadata',async()=>{
    const f=fixture();const [a,b]=await Promise.all([f.open(),f.open('support','Delivery Help')]);
    assert.equal(a.name,'discord-nitro-0001');assert.equal(b.name,'delivery-help-0002');
    assert.equal(f.tickets.getTicket(a).type,'purchase');assert.equal(f.creates[0].parent,'51');
    assert.equal(f.creates[1].parent,'50');
    f.reload();assert.equal(f.tickets.getTicket(b).number,2);
});

test('startup recovers missing ticket records from Discord channel topics',async()=>{
    const f=fixture();const channel=await f.open();
    f.disk.clear();
    f.reload();

    const recovery=f.tickets.recoverTickets({guilds:{cache:new Collection([[f.guild.id,f.guild]])}});
    assert.equal(recovery.recovered,1);
    assert.equal(recovery.saved,true);
    assert.equal(f.tickets.getTicket(channel).ownerId,f.member.id);
    assert.equal(f.tickets.getTicket(channel).type,'purchase');
    assert.equal(f.tickets.findOpenTicket(f.guild,f.member.id,'purchase'),channel);
    const next=await f.open('support','Another question');
    assert.equal(next.name,'another-question-0002');

    f.reload();
    assert.equal(f.tickets.getTicket(channel).ownerId,f.member.id);
});

test('startup recovery retains closed status from ticket permissions',async()=>{
    const f=fixture();const channel=await f.open();
    channel.permissionOverwrites={cache:new Collection([[f.member.id,{
        id:f.member.id,
        type:OverwriteType.Member,
        deny:new PermissionsBitField(PermissionsBitField.Flags.ViewChannel)
    }]])};
    f.disk.clear();
    f.reload();

    f.tickets.recoverTickets({guilds:{cache:new Collection([[f.guild.id,f.guild]])}});
    const record=f.tickets.getTicket(channel);
    assert.equal(record.status,'closed');
    assert.deepEqual(Array.from(record.lockedMembers),[f.member.id]);
});

test('cannot create a ticket when number persistence fails',async()=>{
    const f=fixture();f.failWrite(true);await assert.rejects(f.open(),/save the ticket number/);assert.equal(f.creates.length,0);
});

test('ticket staff roles are applied to new and existing tickets and support membership',async()=>{
    const f=fixture();
    f.config.ticketStaffRoles=['700'];
    const channel=await f.open();
    assert(f.creates[0].permissionOverwrites.some(overwrite=>overwrite.id==='700'));
    const overwrites=new Map([['700',{id:'700'}]]);
    channel.permissionOverwrites={
        cache:{has:id=>overwrites.has(id)},
        edit:async(id,permissions)=>overwrites.set(id,permissions),
        delete:async id=>overwrites.delete(id)
    };

    f.config.ticketStaffRoles=['701'];
    const sync=await f.tickets.syncSupportRoles(f.guild,['700']);
    assert.equal(sync.failed.length,0);
    assert.equal(overwrites.has('700'),false);
    assert.equal(overwrites.get('701').ViewChannel,true);
    const ticketStaff={guild:f.guild,permissions:new PermissionsBitField(),roles:{cache:new Collection([['701',{id:'701'}]])}};
    assert.equal(f.tickets.isSupport(ticketStaff),true);
});

for(const [type,destination] of [['purchase','61'],['support','60'],['replacement','60']]) {
    test(`done routes ${type} transcript to ${destination}, grants opener role, and closes without deleting`,async()=>{
        const f=fixture();const channel=await f.open(type);const done=f.makeCompleter(f.tickets);
        const result=await done.complete(channel,f.staff);
        assert.equal(result.ok,true);assert.equal(f.posts[0].id,destination);
        assert.deepEqual(f.roleAdds,['900000000000000001']);
        assert.equal(f.tickets.getTicket(channel).ownerId,'222');
        assert.equal(f.tickets.getTicket(channel).status,'closed');
        assert(f.tickets.getTicket(channel).doneAt);assert.equal(result.transcript.messageId,'8001');
    });
}

test('missing destination or failed transcript send never grants a role',async()=>{
    const f=fixture();const channel=await f.open();const done=f.makeCompleter(f.tickets);
    f.config.buyTicketLogChannel=null;let r=await done.complete(channel,f.staff);assert.equal(r.ok,false);assert.equal(f.posts.length,0);assert.equal(f.roleAdds.length,0);
    f.config.buyTicketLogChannel='61';f.failLog(true);r=await done.complete(channel,f.staff);assert.equal(r.ok,false);assert.equal(f.roleAdds.length,0);
});

test('message history failures cannot become a successful empty transcript',async()=>{
    const f=fixture();const channel=await f.open();f.failRead(true);
    const r=await f.makeCompleter(f.tickets).complete(channel,f.staff);
    assert.equal(r.ok,false);assert.equal(f.posts.length,0);assert.equal(f.roleAdds.length,0);
});

test('role failure preserves transcript, and retry after reload does not duplicate it',async()=>{
    const f=fixture();const channel=await f.open();f.position(0);
    let r=await f.makeCompleter(f.tickets).complete(channel,f.staff);
    assert.equal(r.ok,false);assert(r.transcript);assert.equal(f.posts.length,1);assert.equal(f.roleAdds.length,0);
    f.reload();f.position(1);r=await f.makeCompleter(f.tickets).complete(channel,f.staff);
    assert.equal(r.ok,true);assert.equal(f.posts.length,1);assert.equal(f.roleAdds.length,1);
    r=await f.makeCompleter(f.tickets).complete(channel,f.staff);assert.equal(r.ok,true);assert.equal(f.posts.length,1);assert.equal(f.roleAdds.length,1);
});

test('done retries closing without duplicating transcript or role assignment',async()=>{
    const f=fixture();const channel=await f.open();f.failLock(true);
    let result=await f.makeCompleter(f.tickets).complete(channel,f.staff);
    assert.equal(result.ok,false);assert.match(result.error,/could not be closed/);
    assert.equal(f.posts.length,1);assert.equal(f.roleAdds.length,1);
    assert.notEqual(f.tickets.getTicket(channel).status,'closed');

    f.failLock(false);
    result=await f.makeCompleter(f.tickets).complete(channel,f.staff);
    assert.equal(result.ok,true);assert.equal(result.roleAlreadyPresent,true);
    assert.equal(f.posts.length,1);assert.equal(f.roleAdds.length,1);
    assert.equal(f.tickets.getTicket(channel).status,'closed');
});

test('missing Manage Roles and opener leaving server produce partial-success feedback',async()=>{
    const f=fixture();const channel=await f.open();const done=f.makeCompleter(f.tickets);f.manageRoles(false);
    let r=await done.complete(channel,f.staff);assert.equal(r.ok,false);assert.match(r.error,/Manage Roles/);assert(r.transcript);
    f.manageRoles(true);f.ownerGone(true);r=await done.complete(channel,f.staff);assert.equal(r.ok,false);assert.match(r.error,/no longer/);assert.equal(f.posts.length,1);
});

test('write failure after transcript prevents role assignment and reports saved transcript',async()=>{
    const f=fixture();const channel=await f.open();f.failWrite(true);
    const r=await f.makeCompleter(f.tickets).complete(channel,f.staff);
    assert.equal(r.ok,false);assert(r.transcript);assert.equal(f.roleAdds.length,0);
});

test('done blocks non-staff, non-ticket channels and concurrent calls',async()=>{
    const f=fixture();const channel=await f.open();const done=f.makeCompleter(f.tickets);
    const bad=await done.complete(channel,{...f.staff,staff:false});assert.equal(bad.ok,false);assert.equal(f.posts.length,0);
    const notTicket=await done.complete({...channel,id:'888',topic:null},f.staff);assert.equal(notTicket.ok,false);
    const result=await Promise.all([done.complete(channel,f.staff),done.complete(channel,f.staff)]);
    assert.equal(result.filter(r=>r.ok).length,1);assert.equal(f.posts.length,1);
});

test('manual rename uses requested name and restricts edits to staff in tickets',async()=>{
    let record=true;let staff=true;let actualName;const replies=[];
    const command=load('commands/tickets/rename.js',{'../../utils/ticketManager':{getTicket:()=>record,isSupport:()=>staff},'../../utils/serverConfig':{getPrefix:()=>'.'}});
    const message={guild:{id:'111'},member:{},author:{tag:'staff'},channel:{id:'555',name:'old-0001',setName:async name=>{actualName=name;},send:async p=>replies.push(p)},reply:async p=>{replies.push(p);return {edit:async p=>replies.push(p)};}};
    staff=false;await command.execute(message,['new']);assert.equal(actualName,undefined);
    staff=true;record=false;await command.execute(message,['new']);assert.equal(actualName,undefined);
    record=true;await command.execute(message,['Waiting','For','Payment']);assert.equal(actualName,'waiting-for-payment');
    assert.equal(replies.at(-1).embeds[0].data.title,'Ticket Renamed');
});
