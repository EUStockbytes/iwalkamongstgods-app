const fs = require('node:fs');
const path = require('node:path');

const BITRATES = {
  '1-3': [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  '2-3': [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]
};
const SAMPLE_RATES = {
  3: [44100, 48000, 32000],
  2: [22050, 24000, 16000],
  0: [11025, 12000, 8000]
};

function syncSafeInteger(buffer, offset) {
  return ((buffer[offset] & 0x7f) << 21) |
    ((buffer[offset + 1] & 0x7f) << 14) |
    ((buffer[offset + 2] & 0x7f) << 7) |
    (buffer[offset + 3] & 0x7f);
}

function frameAt(buffer, offset) {
  if (offset + 4 > buffer.length || buffer[offset] !== 0xff || (buffer[offset + 1] & 0xe0) !== 0xe0) return null;
  const versionBits = (buffer[offset + 1] >> 3) & 0x03;
  const layerBits = (buffer[offset + 1] >> 1) & 0x03;
  if (versionBits === 1 || layerBits !== 1) return null;
  const bitrateIndex = (buffer[offset + 2] >> 4) & 0x0f;
  const sampleRateIndex = (buffer[offset + 2] >> 2) & 0x03;
  if (bitrateIndex === 0 || bitrateIndex === 15 || sampleRateIndex === 3) return null;

  const version = versionBits === 3 ? 1 : 2;
  const bitrate = BITRATES[`${version}-3`][bitrateIndex];
  const sampleRate = SAMPLE_RATES[versionBits][sampleRateIndex];
  const padding = (buffer[offset + 2] >> 1) & 0x01;
  const samples = version === 1 ? 1152 : 576;
  const length = Math.floor((version === 1 ? 144000 : 72000) * bitrate / sampleRate) + padding;
  return length > 4 ? { length, samples, sampleRate } : null;
}

function inspect(filePath) {
  const buffer = fs.readFileSync(filePath);
  let offset = buffer.subarray(0, 3).toString('ascii') === 'ID3'
    ? 10 + syncSafeInteger(buffer, 6)
    : 0;
  let frames = 0;
  let samples = 0;
  let sampleRate = 0;

  while (offset + 4 <= buffer.length) {
    const frame = frameAt(buffer, offset);
    if (!frame) {
      if (!frames) {
        offset += 1;
        continue;
      }
      break;
    }
    frames += 1;
    samples += frame.samples;
    sampleRate = frame.sampleRate;
    offset += frame.length;
  }

  if (!frames || !sampleRate) throw new Error(`No MPEG Layer III frames found in ${filePath}`);
  return {
    file: path.basename(filePath),
    frames,
    sampleRate,
    durationSeconds: samples / sampleRate
  };
}

if (require.main === module) {
  const directory = process.argv[2];
  if (!directory) throw new Error('Pass the directory containing MP3/MPEG files.');
  const results = fs.readdirSync(directory, { withFileTypes: true })
    .filter(entry => entry.isFile() && /\.(mp3|mpeg)$/i.test(entry.name))
    .map(entry => inspect(path.join(directory, entry.name)));
  console.log(JSON.stringify(results, null, 2));
}

module.exports = { frameAt, inspect, syncSafeInteger };
