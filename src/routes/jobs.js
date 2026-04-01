const express = require('express');
const { getJob, getJobResult } = require('../services/jobService');

const router = express.Router();

router.get('/jobs/:id', (req, res) => {
  res.json(getJob(req.params.id));
});

router.get('/jobs/:id/result', (req, res) => {
  res.json(getJobResult(req.params.id));
});

module.exports = router;
