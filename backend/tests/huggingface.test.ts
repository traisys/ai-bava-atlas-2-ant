import assert from "node:assert/strict";
import test from "node:test";

import {
  extractLicenseFromTags,
  validateHfFilePath,
  validateHfRepoId,
} from "../src/gateway/huggingface/HuggingFaceService";

test("validateHfRepoId accepts valid dataset repo IDs and blocks traversal/injection", () => {
  assert.equal(validateHfRepoId("lavita/MedQuAD"), "lavita/MedQuAD");
  assert.equal(validateHfRepoId("pubmed_qa"), "pubmed_qa");

  assert.throws(() => validateHfRepoId("../etc/passwd"));
  assert.throws(() => validateHfRepoId("org/repo/extra"));
  assert.throws(() => validateHfRepoId("https://evil.com/dataset"));
  assert.throws(() => validateHfRepoId(""));
});

test("validateHfFilePath accepts nested dataset paths and blocks traversal", () => {
  assert.equal(
    validateHfFilePath("data/train-00000-of-00001.parquet"),
    "data/train-00000-of-00001.parquet",
  );
  assert.equal(validateHfFilePath("/README.md"), "README.md");

  assert.throws(() => validateHfFilePath("../../secret.txt"));
  assert.throws(() => validateHfFilePath("data\\windows.csv"));
  assert.throws(() => validateHfFilePath("file\0.csv"));
});

test("extractLicenseFromTags extracts license identifier", () => {
  assert.equal(
    extractLicenseFromTags(["task_categories:question-answering", "license:cc-by-4.0"]),
    "cc-by-4.0",
  );
  assert.equal(extractLicenseFromTags(["size_categories:1K<n<10K"]), null);
});
