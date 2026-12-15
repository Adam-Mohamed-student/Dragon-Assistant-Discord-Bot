const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Collection, ChannelType, ContainerBuilder, MessageFlags } = require('discord.js');
const { createManager, DAY, WEEK, noticePayload, parseInterval, formatInterval } = require('../utils/autoPurgeManager');
const epoch = 1420070400000n;
function idAt(time, suffix = 1) { return (((BigInt(time) - epoch) << 22n) + BigInt(suffix)).toString(); }
function fixture(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dragon-purge-'));
    const file = path.join(dir, 'auto_purge.json');
    const base = Date.UTC(2026, 10, 2);
    let time = base;
    const rows = new Map(); const removed = []; const bulk = []; const sent = [];
    let permission = true; let fetchFailure = null; let sendFailure = false; let deleteFailure = null; let onBulk = null;
    const guild = { id: '123', emojis: {cache: new Collection()}, members: { me: {} }, channels: {} };
    const channel = { id: '456', type: ChannelType.GuildText, guild,
        permissionsFor: () => ({has: () => permission}),
        messages: {
            fetch: async ({before, limit}) => {
                if (fetchFailure) throw fetchFailure;
                return new Collection([...rows.entries()].filter(([id]) => BigInt(id) < BigInt(before)).sort(([a],[b]) => BigInt(a)>BigInt(b)?-1:1).slice(0,limit));
            },
            delete: async id => { if (deleteFailure) throw deleteFailure; rows.delete(id); removed.push(id); }
        },
        bulkDelete: async ids => {
            if (deleteFailure) throw deleteFailure;
            bulk.push(ids);
            for (const id of ids) { rows.delete(id); removed.push(id); }
            if (onBulk) { const fn=onBulk; onBulk=null; fn(); }
            return new Collection(ids.map(id=>[id,{}]));
        },
        send: async payload => { if (sendFailure) throw new Error('notice unavailable'); sent.push(payload); }
    };
    guild.channels.fetch = async () => channel;
    const client = { guilds: {cache: new Collection([[guild.id,guild]])} };
    const managers = [];
    const make = () => { const m=createManager({file,now:()=>time});managers.push(m);return m; };
    const manager=make();
    t.after(()=>{managers.forEach(m=>m.stop());fs.rmSync(dir,{recursive:true,force:true});});
    return { base,file,channel,guild,client,rows,removed,bulk,sent,manager,make,
        setTime: n=>time=n, setPermission: p=>permission=p, setFetchFailure: e=>fetchFailure=e,
        setSendFailure: b=>sendFailure=b, setDeleteFailure: e=>deleteFailure=e, onBulk: fn=>onBulk=fn,
        add: (when,pinned=false,seq=1)=>{const id=idAt(when,seq);rows.set(id,{id,createdTimestamp:when,pinned});return id;}
    };
}

test('first purge waits 24h; duplicate setup preserves schedule; persists and reloads', async t=>{
    const f=fixture(t);const m=f.manager;
    const banner='https://cdn.example.com/purge-banner.png';
    assert.equal(m.configure(f.channel,'999',banner,DAY).record.nextAt,f.base+DAY);
    assert.equal(m.get('456').bannerUrl,banner);
    f.setTime(f.base+1000);
    assert.equal(m.configure(f.channel,'999',banner).created,false);
    assert.equal(m.get('456').nextAt,f.base+DAY);
    const restored=f.make();assert.equal(restored.get('456').nextAt,f.base+DAY);
    assert.equal(restored.get('456').bannerUrl,banner);
    restored.init(f.client);await restored.sweep();assert.equal(f.sent.length,0);
    f.setTime(f.base+DAY);await restored.sweep();assert.equal(f.sent.length,1);
    assert.equal(restored.get('456').nextAt,f.base+2*DAY);
    assert.equal(f.sent[0].components[0].components[0].items[0].media.url,banner);
    const schedule=restored.get('456').nextAt;
    const updated=restored.configure(f.channel,'999');
    assert.equal(updated.record.bannerUrl,null);
    assert.equal(updated.record.nextAt,schedule);
});

test('banner URLs must be HTTPS and may be explicitly cleared',t=>{
    const f=fixture(t);
    assert.throws(()=>f.manager.configure(f.channel,'999','http://example.com/banner.png'),/HTTPS/);
    assert.throws(()=>f.manager.configure(f.channel,'999','javascript:alert(1)'),/HTTPS/);
    assert.equal(f.manager.get('456'),null);
    assert.equal(f.manager.configure(f.channel,'999','none').record.bannerUrl,null);
});

test('clears >100 messages including pins and old messages, preserves messages arriving mid-purge',async t=>{
    const f=fixture(t);const m=f.manager;m.configure(f.channel,'999',null,DAY);m.init(f.client);
    for(let i=1;i<=205;i++)f.add(f.base-1000-i,i===1);
    const old=f.add(f.base-30*DAY,true);
    let fresh;f.onBulk(()=>fresh=f.add(f.base+DAY+1));
    f.setTime(f.base+DAY);await m.sweep();
    assert.equal(f.removed.length,206);assert(f.removed.includes(old));
    assert.equal(f.bulk.length,3);assert.equal(f.rows.size,1);assert(f.rows.has(fresh));
    assert.equal(f.sent.length,1);assert.equal(m.get('456').deleted,206);
    await m.sweep();assert.equal(f.sent.length,1);
});

test('missed runs after downtime perform one catch-up purge',async t=>{
    const f=fixture(t);f.manager.configure(f.channel,'999',null,DAY);const m=f.make();m.init(f.client);
    f.add(f.base);f.setTime(f.base+5*DAY);await m.sweep();
    assert.equal(f.sent.length,1);assert.equal(m.get('456').nextAt,f.base+6*DAY);
    await m.sweep();assert.equal(f.sent.length,1);
});

test('missing permissions block configuration and scheduled deletion',async t=>{
    const f=fixture(t);const m=f.manager;f.setPermission(false);
    assert.throws(()=>m.configure(f.channel,'999'),/Missing permissions/);
    assert.equal(m.get('456'),null);
    f.setPermission(true);m.configure(f.channel,'999',null,DAY);m.init(f.client);f.add(f.base);
    f.setPermission(false);f.setTime(f.base+DAY);await m.sweep();
    assert.equal(f.removed.length,0);assert.equal(f.sent.length,0);
    assert.match(m.get('456').lastError,/Missing permissions/);
    f.setPermission(true);f.setTime(f.base+DAY+5*60*1000);await m.sweep();assert.equal(f.removed.length,1);
});

test('failed deletion retries the original boundary without clearing newly arrived messages',async t=>{
    const f=fixture(t);const m=f.manager;m.configure(f.channel,'999',null,DAY);m.init(f.client);
    const old=f.add(f.base);f.setTime(f.base+DAY);f.setDeleteFailure(Object.assign(new Error('temporary'),{code:50013}));
    await m.sweep();assert.equal(f.sent.length,0);assert(m.get('456').before);
    const fresh=f.add(f.base+DAY+1);f.setDeleteFailure(null);f.setTime(f.base+DAY+5*60*1000);
    await m.sweep();assert(f.removed.includes(old));assert(f.rows.has(fresh));assert.equal(f.sent.length,1);
});

test('notice failure records an error without repeating the successful purge',async t=>{
    const f=fixture(t);const m=f.manager;m.configure(f.channel,'999',null,DAY);m.init(f.client);f.add(f.base);
    f.setSendFailure(true);f.setTime(f.base+DAY);await m.sweep();
    assert.match(m.get('456').lastError,/notice failed/);assert.equal(m.get('456').nextAt,f.base+2*DAY);
    const fresh=f.add(f.base+DAY+1);f.setTime(f.base+DAY+600000);await m.sweep();assert(f.rows.has(fresh));
});

test('disabling persists; wrong guild cannot remove schedules; cancellation stops remaining batches',async t=>{
    const f=fixture(t);const m=f.manager;m.configure(f.channel,'999',null,DAY);m.init(f.client);
    assert.equal(m.remove('456','777'),false);
    for(let i=1;i<=205;i++)f.add(f.base-i);
    f.onBulk(()=>m.remove('456','123'));f.setTime(f.base+DAY);await m.sweep();
    assert.equal(f.removed.length,100);assert.equal(f.sent.length,0);assert.equal(m.get('456'),null);
    assert.equal(f.make().get('456'),null);
});

test('parallel sweeps do not duplicate deletion or notices',async t=>{
    const f=fixture(t);const m=f.manager;m.configure(f.channel,'999',null,DAY);m.init(f.client);f.add(f.base);
    f.setTime(f.base+DAY);await Promise.all([m.sweep(),m.sweep(),m.sweep()]);
    assert.equal(f.removed.length,1);assert.equal(f.sent.length,1);
});

test('unknown/deleted channel is removed, temporary channel fetch error is retained',async t=>{
    const f=fixture(t);const m=f.manager;m.configure(f.channel,'999',null,DAY);m.init(f.client);
    f.guild.channels.fetch=async()=>{throw Object.assign(new Error('network'),{code:500});};
    f.setTime(f.base+DAY);await m.sweep();assert(m.get('456'));
    f.guild.channels.fetch=async()=>{throw Object.assign(new Error('unknown'),{code:10003});};
    f.setTime(f.base+DAY+300000);await m.sweep();assert.equal(m.get('456'),null);
});

test('malformed persisted data fails closed',t=>{
    const f=fixture(t);fs.writeFileSync(f.file,'{invalid');assert.throws(f.make);
});

test('notice omits a banner by default and includes only the configured custom image',()=>{
    const guild={emojis:{cache:new Collection()}};
    const payload=noticePayload(guild,Date.UTC(2026,10,3));
    assert.equal(payload.flags,MessageFlags.IsComponentsV2);
    const container=new ContainerBuilder(payload.components[0]).toJSON();
    assert.notEqual(container.components[0].type,12);
    const json=JSON.stringify(container);
    for(const text of ['✅','⏳','⏱','DragonSky','Every 24 hours'])assert(json.includes(text));
    assert(!json.includes('dragonsky-auto-purge.png'));
    const custom=noticePayload(guild,Date.UTC(2026,10,3),'https://cdn.example.com/banner.png');
    const customContainer=new ContainerBuilder(custom.components[0]).toJSON();
    assert.equal(customContainer.components[0].type,12);
    assert(JSON.stringify(customContainer).includes('https://cdn.example.com/banner.png'));
    assert(!json.includes('Blaze'));assert.deepEqual(payload.allowedMentions.parse,[]);
});

test('commands use admin permission and valid exports',()=>{
    for(const name of ['setpurgechannel','removepurgechannel','purgechannels','purgeinterval']) {
        const command=require('../commands/admin/'+name);
        assert.equal(command.permission,'admin');assert.equal(command.name,name);assert.equal(typeof command.execute,'function');
    }
});

test('new channels default to one week; each channel keeps its own interval',async t=>{
    const f=fixture(t);const m=f.manager;m.init(f.client);
    assert.equal(m.configure(f.channel,'999').record.nextAt,f.base+WEEK);
    const other={...f.channel,id:'789'};
    assert.equal(m.configure(other,'999',null,3*DAY).record.nextAt,f.base+3*DAY);
    assert.equal(m.get('456').intervalMs,WEEK);assert.equal(m.get('789').intervalMs,3*DAY);
    f.add(f.base);f.setTime(f.base+3*DAY);await m.sweep();
    assert.equal(m.get('789').nextAt,f.base+6*DAY);assert.equal(m.get('456').nextAt,f.base+WEEK);
    assert.equal(f.make().get('789').intervalMs,3*DAY);
});

test('reschedule changes interval and next purge, only for the owning guild; later purges use it',async t=>{
    const f=fixture(t);const m=f.manager;m.configure(f.channel,'999');m.init(f.client);
    assert.equal(m.reschedule('456','777',DAY),null);assert.equal(m.reschedule('000','123',DAY),null);
    f.setTime(f.base+1000);
    const record=m.reschedule('456','123',12*60*60*1000);
    assert.equal(record.nextAt,f.base+1000+12*60*60*1000);
    f.add(f.base);f.setTime(record.nextAt);await m.sweep();
    assert.equal(f.sent.length,1);assert.equal(m.get('456').nextAt,record.nextAt+12*60*60*1000);
    assert(JSON.stringify(f.sent[0]).includes('Every 12 hours'));
});

test('reconfiguring an existing channel reschedules only when the interval changes',t=>{
    const f=fixture(t);const m=f.manager;m.configure(f.channel,'999',null,DAY);
    f.setTime(f.base+1000);
    assert.equal(m.configure(f.channel,'999',null,DAY).record.nextAt,f.base+DAY);
    assert.equal(m.configure(f.channel,'999').record.nextAt,f.base+DAY);
    assert.equal(m.configure(f.channel,'999',null,WEEK).record.nextAt,f.base+1000+WEEK);
});

test('interval text is parsed, bounded and formatted; legacy records stay at 24h',t=>{
    assert.equal(parseInterval('1w'),WEEK);assert.equal(parseInterval('12H'),12*60*60*1000);assert.equal(parseInterval(' 3d '),3*DAY);
    for(const bad of ['','0h','30m','91d','1.5d','w','1 week',null])assert.throws(()=>parseInterval(bad),/between 1h and 90d/);
    assert.equal(formatInterval(WEEK),'1 week');assert.equal(formatInterval(2*WEEK),'2 weeks');assert.equal(formatInterval(DAY),'24 hours');
    assert.equal(formatInterval(3*DAY),'3 days');assert.equal(formatInterval(5*60*60*1000),'5 hours');
    const f=fixture(t);
    fs.writeFileSync(f.file,JSON.stringify({version:1,channels:{456:{guildId:'123',channelId:'456',nextAt:f.base+DAY}}}));
    const legacy=f.make();legacy.init(f.client);
    assert.equal(legacy.get('456').intervalMs,undefined);
    fs.writeFileSync(f.file,JSON.stringify({version:1,channels:{456:{guildId:'123',channelId:'456',nextAt:1,intervalMs:5}}}));
    assert.throws(f.make,/Invalid auto purge schedule/);
});
