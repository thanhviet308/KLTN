/**
 * Submit a Supervised Fine-Tuning (SFT) job on Google Cloud Vertex AI
 * using @google/genai and the generated train.jsonl / validation.jsonl on GCS.
 *
 * Prerequisites:
 *   1. gcloud auth application-default login
 *   2. Upload datasets to Google Cloud Storage:
 *      gsutil cp ai-training/data/train.jsonl gs://<YOUR_BUCKET>/pingpong-ai/train.jsonl
 *      gsutil cp ai-training/data/validation.jsonl gs://<YOUR_BUCKET>/pingpong-ai/validation.jsonl
 *   3. Run:
 *      GEMINI_VERTEX_PROJECT=<GCP_PROJECT_ID> \
 *      GEMINI_VERTEX_LOCATION=us-central1 \
 *      TRAIN_GCS_URI=gs://<YOUR_BUCKET>/pingpong-ai/train.jsonl \
 *      VAL_GCS_URI=gs://<YOUR_BUCKET>/pingpong-ai/validation.jsonl \
 *      node ai-training/submit-vertex-tuning.mjs
 */
import { GoogleGenAI } from '@google/genai';

const project = process.env.GEMINI_VERTEX_PROJECT?.trim();
const location = process.env.GEMINI_VERTEX_LOCATION?.trim() || 'us-central1';
const baseModel = process.env.BASE_TUNING_MODEL?.trim() || 'gemini-2.5-flash';
const trainUri = process.env.TRAIN_GCS_URI?.trim();
const valUri = process.env.VAL_GCS_URI?.trim();
const displayName =
  process.env.TUNED_DISPLAY_NAME?.trim() || 'pingpong-ai-chat-sft-v1';
const epochs = Number(process.env.TUNING_EPOCHS ?? 4);

if (!project || !trainUri) {
  console.error(
    'Missing required env vars: GEMINI_VERTEX_PROJECT and TRAIN_GCS_URI',
  );
  process.exit(1);
}

const ai = new GoogleGenAI({
  vertexai: true,
  project,
  location,
});

async function main() {
  console.log('Submitting Vertex AI Supervised Fine-Tuning job...');
  console.log({
    project,
    location,
    baseModel,
    trainUri,
    valUri,
    epochs,
    displayName,
  });

  const job = await ai.tunings.tune({
    baseModel,
    trainingDataset: {
      gcsUri: trainUri,
    },
    config: {
      tunedModelDisplayName: displayName,
      epochCount: epochs,
      ...(valUri
        ? {
            validationDataset: {
              gcsUri: valUri,
            },
          }
        : {}),
    },
  });

  console.log('Tuning job created:', job.name);
  console.log('Initial state:', job.state);

  const terminalStates = new Set([
    'JOB_STATE_SUCCEEDED',
    'JOB_STATE_FAILED',
    'JOB_STATE_CANCELLED',
  ]);

  let current = job;
  while (current.name && !terminalStates.has(String(current.state))) {
    await new Promise((resolve) => setTimeout(resolve, 30_000));
    current = await ai.tunings.get({ name: current.name });
    console.log(`[${new Date().toISOString()}] State: ${current.state}`);
  }

  if (String(current.state) !== 'JOB_STATE_SUCCEEDED') {
    console.error('Tuning job did not succeed:', current);
    process.exit(1);
  }

  const endpoint = current.tunedModel?.endpoint || current.tunedModel?.model;
  console.log('\nFine-tuning succeeded!');
  console.log('Add these lines to apps/api/.env to activate the tuned model:');
  console.log(`GEMINI_VERTEX_PROJECT=${project}`);
  console.log(`GEMINI_VERTEX_LOCATION=${location}`);
  console.log(`GEMINI_CHAT_TUNED_MODEL=${endpoint}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
