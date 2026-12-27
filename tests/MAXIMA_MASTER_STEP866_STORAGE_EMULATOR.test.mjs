// Demo-project only. Real Firestore+Storage Emulator rules, no live data.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs';
import {initializeTestEnvironment, assertFails, assertSucceeds} from '@firebase/rules-unit-testing';
import {doc,setDoc} from 'firebase/firestore';
import {ref, uploadBytes, getMetadata} from 'firebase/storage';

const projectId='demo-maxima-storage-step866';
const owner='teacher-maxima', another='teacher-other';
const audio=`listening-audios/${owner}/clip.mp3`;
const map=`listening-map-images/${owner}/map.png`;
const material=`materials/${owner}/mat-a/material.pdf`;
const logo='school-branding/maxima/logo.png';
const user=(role, schoolId='maxima', flags={})=>({role,schoolId,status:'approved',deleted:false,archived:false,permanentDeleteInProgress:false,...flags});
const content={size:4,type:'audio/mpeg'};
const asset=(context,path)=>ref(context.storage(),path);
const check=(env,uid,path)=>getMetadata(asset(env.authenticatedContext(uid),path));

test('storage rules E2E: identity, tenants, materials, branding', async t=>{
  for(const host of ['FIRESTORE_EMULATOR_HOST','FIREBASE_STORAGE_EMULATOR_HOST']){
    assert.match(process.env[host]||'', /^(127\.0\.0\.1|localhost):\d+$/)
  }
  const env=await initializeTestEnvironment({
    projectId,
    firestore:{rules:fs.readFileSync('firestore.rules','utf8')},
    storage:{rules:fs.readFileSync('storage.rules','utf8')}
  });
  try {
    await env.clearFirestore();
    await env.clearStorage();
    await env.withSecurityRulesDisabled(async context=>{
      const db=context.firestore();
      for(const [uid,record] of Object.entries({
        'teacher-maxima':user('teacher'),
        'teacher-other':user('teacher','other'),
        'student-maxima':user('student'),
        'student-other':user('student','other'),
        'student-archived':user('student','maxima',{archived:true}),
        'student-deleting':user('student','maxima',{permanentDeleteInProgress:true}),
        'teacher-archived':user('teacher','maxima',{archived:true}),
        'admin':user('admin')
      })) await setDoc(doc(db,'users',uid),record);
      await setDoc(doc(db,'materials','mat-a'),{
        ownerId:owner,teacherId:owner,schoolId:'maxima',recipientIds:['student-maxima','student-other','student-archived'],
        archived:false,deleted:false,storagePath:material
      });
      await uploadBytes(asset(context,audio),new Uint8Array([1,2,3,4]),{
        contentType:'audio/mpeg',customMetadata:{createdBy:owner,schoolId:'maxima'}
      });
      await uploadBytes(asset(context,map),new Uint8Array([137,80,78,71]),{
        contentType:'image/png',customMetadata:{createdBy:owner,schoolId:'maxima'}
      });
      await uploadBytes(asset(context,material),new Uint8Array([37,80,68,70]),{contentType:'application/pdf'});
      await uploadBytes(asset(context,logo),new Uint8Array([137,80,78,71]),{contentType:'image/png'});
    });
    await t.test('direct SDK downloads are disabled even for same-school users',async()=>{
      for (const uid of ['student-maxima',owner,'admin']) {
        await assertFails(check(env,uid,audio));
        await assertFails(check(env,uid,map));
      }
    });
    await t.test('cross-school student cannot read teacher listening assets',async()=>{
      await assertFails(check(env,'student-other',audio));
      await assertFails(check(env,'student-other',map));
    });
    await t.test('archived and deleting profiles cannot read audio',async()=>{
      await assertFails(check(env,'student-archived',audio));
      await assertFails(check(env,'student-deleting',audio));
    });
    await t.test('archived teacher cannot read audio or material',async()=>{
      await assertFails(check(env,'teacher-archived',audio));
      await assertFails(check(env,'teacher-archived',material));
    });
    await t.test('assigned same-school student can open material',async()=>{
      await assertSucceeds(check(env,'student-maxima',material));
    });
    await t.test('assigned student at another school cannot open material',async()=>{
      await assertFails(check(env,'student-other',material));
    });
    await t.test('archived material is no longer readable by recipient',async()=>{
      await env.withSecurityRulesDisabled(async ctx=>{
        await setDoc(doc(ctx.firestore(),'materials','mat-a'),{archived:true},{merge:true});
      });
      await assertFails(check(env,'student-maxima',material));
    });
    await t.test('school logos remain readable before login',async()=>{
      await assertSucceeds(getMetadata(asset(env.unauthenticatedContext(),logo)));
    });
    await t.test('master library objects always deny direct client access',async()=>{
      await assertFails(getMetadata(asset(env.authenticatedContext('admin'),'self-study-master/x/assets/file.pdf')));
    });
    await t.test('future owner audio upload must use canonical school metadata',async()=>{
      const meta={createdBy:owner,schoolId:'maxima',listeningId:'lesson1',privateMediaV1:'pending_private_v1'};
      const upload=(uid,path,customMetadata,contentType='audio/mpeg')=>uploadBytes(
        asset(env.authenticatedContext(uid),path),new Uint8Array([1]),{contentType,customMetadata});
      const path=`listening-audios/${owner}/valid.mp3`;
      await assertSucceeds(upload(owner,path,meta));
      await assertSucceeds(upload(owner,`listening-map-images/${owner}/valid.png`,meta,'image/png'));
      await assertFails(upload(owner,path,meta));
      await assertFails(upload(owner,`listening-audios/${owner}/forged.mp3`,{...meta,schoolId:'other'}));
      await assertFails(upload(owner,`listening-audios/${owner}/no-staging.mp3`,{createdBy:owner,schoolId:'maxima'}));
      await assertFails(upload('teacher-archived','listening-audios/teacher-archived/archived.mp3',
        {...meta,createdBy:'teacher-archived'}));
    });
    console.log('STEP866_STORAGE_RULES_E2E=PASS');
  }finally{await env.cleanup();}
});
