import test from 'node:test';
import assert from 'node:assert/strict';
import * as fitModule from '../site/tracker/fit.mjs';
import screening from './fixtures/profile/screening.json' with {type: 'json'};

const day = '2026-11-19';
const {assessFit, fitLabel, fitSummary} = fitModule;
const profile = {...screening, locale: {country: 'India'}};
const base = {role: 'Platform Engineer', location: 'Pune', experience: '3-6 years', skills: 'Kotlin, Kafka, Terraform'};
const assess = (patch, today = day) => assessFit({...base, ...patch}, profile, today);
const gate = (result, name) => result.gates.find(entry => entry.name === name);

test('location distinguishes home options, clearly foreign locations, and ambiguity', () => {
  for (const [location, status] of [
    ['Poona', 'pass'], ['Ahmedabad, Gujarat', 'pass'], ['Remote only • India', 'pass'],
    ['Remote only • Everywhere', 'pass'], ['Chennai, Tamil Nadu', 'ok'], ['Bengaluru', 'ok'], ['Kochi', 'ok'],
    ['Remote (US only)', 'fail'], ['dubai', 'fail'], ['Ahmedabad, Pakistan', 'fail'],
    ['Worldwide remote excluding India', 'fail'], ['Remote only', 'unknown'], ['2 Locations', 'unknown'],
    ['Greater Indianapolis', 'unknown'], ['', 'unknown'], ['Toronto / Pune', 'pass']
  ]) assert.equal(gate(assess({location}), 'location').status, status, location);
});

test('location follows the profile country, and without one only preferred places pass', () => {
  const us = {...profile, locale: {country: 'United States'}, locations: {preferred: [{name: 'Seattle', aliases: []}, {name: 'United States remote', aliases: []}]}};
  for (const [location, status] of [
    ['Seattle, WA', 'pass'], ['Austin, Texas', 'ok'], ['Remote (US only)', 'pass'], ['Pune, India', 'fail'], ['London, UK', 'fail']
  ]) assert.equal(gate(assessFit({...base, location}, us, day), 'location').status, status, location);
  assert.equal(gate(assessFit({...base, location: 'Pune, India'}, us, day), 'location').reason, 'The stated location is outside United States.');
  const unset = {...profile, locale: {country: ''}};
  for (const [location, status] of [['Pune', 'pass'], ['Berlin', 'unknown'], ['Chennai', 'unknown']]) {
    assert.equal(gate(assessFit({...base, location}, unset, day), 'location').status, status, location);
  }
});

test('experience parses minimums and ranges against completed years', () => {
  for (const [experience, status] of [
    ['3-6 years', 'pass'], ['2 to 5 Yrs', 'pass'], ['4–5 yrs', 'pass'], ['min 4 years', 'pass'],
    ['Reviewed minimum 4 years; see requirements', 'pass'], ['0-2 years', 'pass'], ['6+ yrs', 'stretch'],
    ['6+', 'stretch'], ['min. 5.5 yr', 'stretch'], ['7 yrs', 'fail'], ['not established', 'unknown'],
    ['5 years; 3 years; 1 year', 'unknown'], ['6-3 years', 'unknown'], ['18 months', 'unknown']
  ]) assert.equal(gate(assess({experience}), 'experience').status, status, experience);
  assert.match(gate(assess({experience: 'up to 3 years'}), 'experience').reason, /above the stated range/);
  assert.equal(gate(assess({experience: '5 years'}, '2026-02-28'), 'experience').status, 'stretch');
  assert.equal(gate(assess({experience: '5 years'}, '2026-03-01'), 'experience').status, 'pass');
});

test('target title families use token boundaries and leave unrelated titles unknown', () => {
  for (const role of ['Data Engineer II', 'Platform Engineer', 'SRE', 'Site Reliability Engineer', 'Back-end Engineer']) {
    assert.equal(gate(assess({role}), 'title').status, 'pass', role);
  }
  for (const role of ['', 'Senior Architect', 'Database Administrator', 'SREs']) {
    assert.equal(gate(assess({role}), 'title').status, 'unknown', role);
  }
});

test('skills use bounded posting text, deduplicate aliases, and distinguish neighboring names', () => {
  const {skills} = assess({
    skills: 'Node.js, Postgres, React Native, Node, K8s, C++, .NET',
    requirements: 'Kotlin (JVM), Java, PostgreSQL, TensorFlow',
    description: 'Go or Golang is welcome. Can go fast. Express your opinions. Kubernetes node pool.'
  });
  assert.deepEqual(skills.matched.map(skill => skill.name), ['Node', 'PostgreSQL', 'Kubernetes', 'Kotlin', 'Java', 'Go']);
  assert.deepEqual(skills.missing, ['React Native', 'C++', '.NET', 'TensorFlow']);
  assert.equal(skills.total, 10);
  assert.deepEqual(skills.matched[0].claims, ['S01', 'S03']);
  assert.equal(assess({skills: '', requirements: 'Kotlins react_native', description: 'Please go to each node group.'}).skills.total, 0);
  assert.equal(assess({skills: '', description: `${'🌱'.repeat(11994)} Kafka Java`}).skills.total, 1);
});

test('fit applies the strong, fair, weak and unknown thresholds', () => {
  assert.equal(assess({skills: 'Kotlin, Kafka, Terraform, Rust, Swift'}).verdict, 'strong');
  assert.equal(assess({skills: 'Kotlin, Kafka'}).verdict, 'fair');
  assert.equal(assess({skills: 'Kotlin, Kafka, Terraform, Rust, Swift, Ruby'}).verdict, 'fair');
  assert.equal(assess({location: 'Delhi'}).verdict, 'fair');
  assert.equal(assess({experience: '6+'}).verdict, 'fair');
  assert.equal(assess({skills: 'Kotlin, Kafka, Terraform, Java, Kubernetes, GCP, SQL, Rust, Swift, Ruby, Django, Flask, MySQL, Angular, Vue, Jest, C++, Azure, Jenkins, Selenium'}).verdict, 'fair');
  assert.equal(assess({skills: 'Rust, Java, Swift'}).verdict, 'weak');
  assert.equal(assess({skills: ' ', experience: ''}).verdict, 'unknown');
});

test('no recognised skills use the other gates and show No skills listed', () => {
  const sparse = assess({skills: 'Teamwork', experience: ''});
  assert.equal(gate(sparse, 'skills').status, 'unknown');
  assert.equal(sparse.verdict, 'unknown');
  const eligible = assess({skills: ''});
  assert.equal(eligible.verdict, 'fair');
  assert.equal(fitLabel(fitSummary(eligible)), 'No skills listed');
});

test('skill matching reads the title and keeps AWS service evidence specific', () => {
  const {skills} = assess({role: 'Kotlin Platform Engineer', skills: 'AWS, Amazon Web Services, AWS Lambda, AWS S3'});
  assert.deepEqual(skills.matched.map(skill => skill.name), ['AWS', 'AWS S3', 'Kotlin']);
  assert.deepEqual(skills.missing, ['AWS Lambda']);
  assert.ok(skills.matched[0].claims.includes('W05'));
  const specific = assess({skills: 'AWS Lambda, AWS DynamoDB'}).skills;
  assert.deepEqual(specific.matched, []);
  assert.deepEqual(specific.missing, ['AWS Lambda', 'DynamoDB']);
  const withLambda = {...profile, skills: [...profile.skills, {name: 'AWS Lambda', claims: ['W02']}]};
  assert.deepEqual(assessFit({skills: 'Amazon Lambda'}, withLambda, day).skills.matched, [{name: 'AWS Lambda', claims: ['W02']}]);
});

test('failing gates override skill fit, preserve gate order and expose the first reason', () => {
  const result = assess({location: 'Berlin', experience: '9+ years'});
  assert.equal(result.verdict, 'no');
  assert.deepEqual(result.gates.map(({name, status}) => [name, status]), [
    ['location', 'fail'], ['experience', 'fail'], ['title', 'pass'], ['skills', 'pass']
  ]);
  assert.equal(result.firstFail, 'The stated location is outside India.');
  assert.equal(assess({experience: '9+ years'}).firstFail, 'Needs 9+ years. You have 5 completed.');
  assert.equal(assess({location: 'London, UK', skills: '', experience: ''}).verdict, 'no');
  assert.equal(assess({}).firstFail, null);
});
