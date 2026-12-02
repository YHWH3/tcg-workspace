import {defineConfig} from '@playwright/test';
import {resolve} from 'node:path';
const output=resolve(process.env.UX_OUTPUT??'.artifacts/ux-lab/latest');
const crmMode=process.env.UX_CRM==='1';
const crmP4Mode=process.env.UX_CRM_P4==='1';
const crmP5aMode=process.env.UX_CRM_P5A==='1';
const crmP5bMode=process.env.UX_CRM_P5B==='1';
const projects=['chromium','firefox','webkit'].flatMap(browserName=>[
  {label:'compact',width:390,height:844,touch:true},
  {label:'tablet',width:820,height:1180,touch:true},
  {label:'desktop',width:1440,height:900,touch:false},
].flatMap(size=>['light','dark'].map(colorScheme=>{
  const baselineRoot=crmP5bMode
    ? '.artifacts/ux-lab/crm-p5b-baselines'
    : crmP5aMode
    ? '.artifacts/ux-lab/crm-p5a-baselines'
    : crmP4Mode
    ? '.artifacts/ux-lab/crm-p4-baselines'
    : crmMode
      ? '.artifacts/ux-lab/crm-core-p4-baselines'
      : size.label==='compact'
        ? '.artifacts/ux-lab/baselines-compact-a11y-fix'
        : size.label==='tablet'
          ? '.artifacts/ux-lab/baselines-tablet-a11y-fix'
          : '.artifacts/ux-lab/baselines';
  return {
    name:`${browserName}-${size.label}-${colorScheme}`,
    snapshotPathTemplate:resolve(`${baselineRoot}/{projectName}/{arg}{ext}`),
    use:{browserName,colorScheme,viewport:{width:size.width,height:size.height},hasTouch:size.touch,deviceScaleFactor:1,...(browserName==='chromium'?{launchOptions:{args:['--ignore-certificate-errors']}}:{})},
  };
})));
export default defineConfig({
  testDir:'.',
  testMatch:crmP5bMode?'crm-p5b-*.spec.mjs':crmP5aMode?'crm-p5a-*.spec.mjs':crmP4Mode?'crm-p4-*.spec.mjs':crmMode?'crm-*.spec.mjs':'*.spec.mjs',
  ...(crmP5bMode||crmP5aMode||crmP4Mode?{}:crmMode?{testIgnore:['crm-p4-*.spec.mjs','crm-p5a-*.spec.mjs','crm-p5b-*.spec.mjs']}:{testIgnore:'crm-*.spec.mjs'}),
  fullyParallel:true,workers:1,retries:0,timeout:90_000,
  outputDir:resolve(output,'test-results'),
  snapshotPathTemplate:resolve(crmP4Mode?'.artifacts/ux-lab/crm-p4-baselines/{projectName}/{arg}{ext}':crmMode?'.artifacts/ux-lab/crm-core-p4-baselines/{projectName}/{arg}{ext}':'.artifacts/ux-lab/baselines/{projectName}/{arg}{ext}'),
  reporter:[['line'],['html',{outputFolder:resolve(output,'html'),open:'never'}],['json',{outputFile:resolve(output,'playwright.json')}]],
  expect:{timeout:15_000,toHaveScreenshot:{animations:'disabled',caret:'hide',maxDiffPixels:0}},
  use:{ignoreHTTPSErrors:true,serviceWorkers:'block',reducedMotion:'reduce',locale:'en-GB',timezoneId:'UTC',trace:'retain-on-failure',screenshot:'only-on-failure',video:'off'},
  projects,
});
