const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const crypto=require('node:crypto');
const vm=require('node:vm');
test('module tabs resolve within the packaged Word web root',()=>{
  assert.equal(read('index.html'),read('www/index.html'));
  const page=read('index.html');
  for(const route of ['tools/movie-maker.html','tools/voice-studio/index.html','tools/calculator.html','tools/prism.html','render/index.html','orb-game.html','spatial-demo.html']){
    assert.ok(page.includes('href="'+route+'"'));
    assert.ok(fs.existsSync(path.join(__dirname,'../www',route)) || fs.existsSync(path.join(__dirname,'..',route)));
  }
  assert.ok(fs.existsSync(path.join(__dirname,'../www/tools/animation-maker.html')));
});
test('known commands open only explicit local module routes',async()=>{
  const code=read('index.html').split('        function openWordTool(prompt) {')[1].split('        function localChecklistRequest(')[0].trimEnd() + '\n';
  const urls=[];
  const context={window:{Capacitor:{Plugins:{WordVoice:{stop:async()=>{}}}},location:{assign:x=>urls.push(x)}}};
  const open=vm.runInNewContext('(function openWordTool(prompt) {'+code+')',context);
  for(const [command,route] of [['open movie maker','tools/movie-maker.html'],['open animation maker','tools/animation-maker.html'],['Go to the PRISM visualizer','tools/prism.html'],['launch calculator','tools/calculator.html'],['open mouth renderer','render/index.html'],['open voice studio','tools/voice-studio/index.html'],['launch voice changer','tools/voice-studio/index.html']]){
    assert.equal(await open(command),true); assert.equal(urls.at(-1),route);
  }
  for(const bad of ['go to work','open constructor','open https://example.com']) assert.equal(await open(bad),false);
});
test('PRISM visualizer assets are local; movie source still contains original editor and export logic',()=>{
 const prism=read('www/tools/prism.html');assert.match(prism,/vendor\/three\.min\.js/);assert.match(prism,/vendor\/prism-tailwind\.css/);
 assert.doesNotMatch(prism,/<script[^>]+src=["']https?:/);
 const movie=read('www/tools/unified/movie-workspace.js');
 assert.match(read('www/tools/movie-maker.html'),/mountMovieWorkspace/);
 assert.match(read('www/tools/animation-maker.html'),/mountMovieWorkspace/);
 for(const marker of ['id=\\"files\\"','id=\\"audioFile\\"','function saveMovie','MediaRecorder','plugins.Filesystem.writeFile','plugins.Share.share'])assert.ok(movie.includes(marker));
});
test('native calculator adapter and existing signing gate are packaged',()=>{
 const bridge=read('android-overlay/prism/PrismMathPlugin.java');
 assert.match(bridge,/new UnitSafeCalculator\(\)\.evaluateExtended\(expr\)/);
 assert.match(read('scripts/prepare-android.py'),/registerPlugin\(PrismMathPlugin.class\)/);
 const workflow=read('.github/workflows/the-word-new-install.yml');
 for(const marker of ['com.robertm142w.theword','THE_WORD_SIGNING_KEY','EXPECTED_CERT','apksigner','tools/movie-maker.html','tools/calculator.html','tools/prism.html'])assert.ok(workflow.includes(marker));
});
