import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyLine, finalizeJob, friendlyError, newJob, publicJob } from '../src/lib/progress.js';
import { createLineSplitter } from '../src/lib/runner.js';

function feed(job, text) {
  text.split('\n').forEach((l) => applyLine(job, l));
}

test('playlist : progression par titre et erreur lisible', () => {
  const job = newJob('1', 'https://www.youtube.com/playlist?list=PL', 10);
  feed(
    job,
    `[youtube:tab] Playlist X: Downloading 10 items of 345
[download] Downloading item 1 of 10
[download] Destination: /tmp/out/Premier titre [abcdefghijk].webm
[download]  42.0% of 3.00MiB at 1.00MiB/s ETA 00:02
[ExtractAudio] Destination: /tmp/out/Premier titre [abcdefghijk].mp3
[download] Downloading item 2 of 10
ERROR: [youtube] zzzzzzzzzzz: Sign in to confirm you’re not a bot. Use --cookies
[download] Downloading item 3 of 10
[download] Destination: /tmp/out/Troisième [ccccccccccc].webm
[download] 100% of 3.00MiB in 00:01`
  );
  finalizeJob(job, 1);
  assert.equal(job.items.length, 3);
  assert.equal(job.items[0].title, 'Premier titre');
  assert.equal(job.items[0].status, 'done');
  assert.equal(job.items[1].status, 'error');
  assert.match(job.items[1].error, /cookies\.txt/);
  assert.equal(job.items[2].status, 'error'); // interrompu : exit code != 0
  assert.equal(job.status, 'partial');
  assert.equal(publicJob(job).current, undefined);
});

test('vidéo seule : sans ligne "item", job terminé', () => {
  const job = newJob('2', 'https://youtu.be/x', 10);
  feed(job, '[download] Destination: /tmp/Solo [abcdefghijk].webm\n[download]  50.0% of 1MiB\n[ExtractAudio] Destination: /tmp/Solo [abcdefghijk].mp3');
  finalizeJob(job, 0);
  assert.equal(job.status, 'done');
  assert.equal(job.items.length, 1);
  assert.equal(job.items[0].percent, 100);
  assert.equal(publicJob(job).percent, 100);
});

test('erreur sur vidéo seule : job en erreur avec message lisible', () => {
  const job = newJob('3', 'https://youtu.be/x', 10);
  feed(job, 'ERROR: [youtube] abcdefghijk: Private video. Sign in if you\'ve been granted access');
  finalizeJob(job, 1);
  assert.equal(job.status, 'error');
  assert.equal(job.error, 'Vidéo privée.');
});

test('erreurs yt-dlp traduites', () => {
  assert.match(friendlyError('Sign in to confirm you’re not a bot'), /anti-robot/);
  assert.match(friendlyError('Video unavailable'), /indisponible/);
  assert.match(friendlyError('ffmpeg not found. Please install'), /ffmpeg/);
  assert.equal(friendlyError('autre chose'), 'autre chose');
});

test('découpage en lignes', () => {
  const lines = [];
  const s = createLineSplitter((l) => lines.push(l));
  s.push('a\nb');
  s.push('c\r[d]\n');
  s.push('fin');
  s.end();
  assert.deepEqual(lines, ['a', 'bc', '[d]', 'fin']);
});

test('fichier déjà téléchargé : titre récupéré', () => {
  const job = newJob('4', 'https://youtu.be/x', 10);
  feed(job, '[download] /tmp/out/Déjà là [abcdefghijk].mp3 has already been downloaded');
  finalizeJob(job, 0);
  assert.equal(job.items[0].title, 'Déjà là');
  assert.equal(job.status, 'done');
});
