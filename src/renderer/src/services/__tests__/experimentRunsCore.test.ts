import { describe, expect, it } from 'vitest'

import {
  compareRuns,
  type ExperimentRun,
  extractMetricsFromJson,
  findConfigFileArgs,
  formatRunCitation,
  hashText,
  isArtifactFile,
  isExperimentRunCommand,
  isMetricsFile,
  mergeMetricSources,
  nextRunSeq,
  parseRunLog,
  parseRunParameters,
  tokenizeCommand
} from '../experimentRunsCore'

function run(partial: Partial<ExperimentRun>): ExperimentRun {
  return {
    id: 'r',
    seq: 1,
    source: 'run-profile',
    command: 'python train.py',
    args: [],
    params: {},
    startedAt: '2026-11-10T00:00:00.000Z',
    exitCode: 0,
    metrics: {},
    metricSources: [],
    artifacts: [],
    ...partial
  }
}

describe('isExperimentRunCommand', () => {
  it.each([
    'python train.py --lr 0.01',
    'cd codes && python -m src.train',
    'CUDA_VISIBLE_DEVICES=0 python3 main.py',
    'uv run train.py',
    'Rscript analysis.R',
    'node scripts/eval.js',
    './run.sh',
    'torchrun --nproc_per_node 2 train.py',
    'cargo run --release'
  ])('records %s', (command) => {
    expect(isExperimentRunCommand(command)).toBe(true)
  })

  it.each([
    'pip install numpy',
    'python -m pip install -r requirements.txt',
    'python --version',
    'python -c "print(1)"',
    'git status',
    'ls results',
    'cat results/metrics.json',
    'npm install',
    'python -m pytest tests',
    'cargo build',
    'conda activate env'
  ])('ignores %s', (command) => {
    expect(isExperimentRunCommand(command)).toBe(false)
  })
})

describe('parseRunParameters', () => {
  it('parses long, equals, short and flag parameters after the script', () => {
    expect(
      parseRunParameters('cd codes && python train.py --lr 0.01 --epochs=20 -b 32 --use-amp --seed -1 data/x.csv')
    ).toEqual({
      script: 'train.py',
      args: ['--lr', '0.01', '--epochs=20', '-b', '32', '--use-amp', '--seed', '-1', 'data/x.csv'],
      params: { lr: '0.01', epochs: '20', b: '32', 'use-amp': 'true', seed: '-1' }
    })
  })

  it('treats the module after -m as the script and keeps quoted values', () => {
    expect(parseRunParameters('python -m src.train --name "run a" --config configs/base.yaml')).toEqual({
      script: 'src.train',
      args: ['--name', 'run a', '--config', 'configs/base.yaml'],
      params: { name: 'run a', config: 'configs/base.yaml' }
    })
  })

  it('tokenizes quotes and finds config files in args', () => {
    expect(tokenizeCommand(`python a.py --x 'b c' ""`)).toEqual(['python', 'a.py', '--x', 'b c', ''])
    expect(findConfigFileArgs(['--config', 'cfg/a.yaml', '--extra=b.json', '--x', '1'])).toEqual([
      'cfg/a.yaml',
      'b.json'
    ])
  })
})

describe('metrics and artifacts', () => {
  it('recognizes metrics files and artifacts by name and folder', () => {
    expect(isMetricsFile('codes/results/exp1.json')).toBe(true)
    expect(isMetricsFile('codes/metrics.json')).toBe(true)
    expect(isMetricsFile('codes/val_metrics.json')).toBe(true)
    expect(isMetricsFile('codes/package.json')).toBe(false)
    expect(isArtifactFile('codes/results/fig/loss.png')).toBe(true)
    expect(isArtifactFile('codes/assets/logo.png')).toBe(false)
  })

  it('flattens numeric values, takes the last value of histories and skips text', () => {
    expect(
      extractMetricsFromJson({
        accuracy: 0.983,
        f1: '0.91',
        model: 'resnet',
        loss: [1.2, 0.8, 0.5],
        test: { auc: 0.97, perClass: { cat: 0.9 } },
        history: [
          { epoch: 1, acc: 0.5 },
          { epoch: 2, acc: 0.7 }
        ],
        ok: true
      })
    ).toEqual({
      accuracy: 0.983,
      f1: 0.91,
      'loss.last': 0.5,
      'test.auc': 0.97,
      'test.perClass.cat': 0.9,
      'history.last.epoch': 2,
      'history.last.acc': 0.7
    })
    expect(Object.keys(extractMetricsFromJson({ a: 1, b: 2, c: 3 }, { maxKeys: 2 }))).toEqual(['a', 'b'])
  })

  it('prefixes keys with the file name only when several metric files exist', () => {
    expect(mergeMetricSources([{ path: 'codes/results/metrics.json', metrics: { acc: 1 } }])).toEqual({
      metrics: { acc: 1 },
      metricSources: [{ path: 'codes/results/metrics.json', keys: ['acc'] }]
    })
    expect(
      mergeMetricSources([
        { path: 'results/train.json', metrics: { acc: 0.9 } },
        { path: 'results/test.json', metrics: { acc: 0.8 } },
        { path: 'results/empty.json', metrics: {} }
      ]).metrics
    ).toEqual({ 'train/acc': 0.9, 'test/acc': 0.8 })
  })
})

describe('run log', () => {
  it('keeps the last line per id, skips broken lines and orders by seq', () => {
    const lines = [
      JSON.stringify(run({ id: 'a', seq: 1, metrics: {} })),
      'not json',
      JSON.stringify(run({ id: 'b', seq: 2 })),
      JSON.stringify(run({ id: 'a', seq: 1, metrics: { acc: 0.9 } }))
    ].join('\n')
    const runs = parseRunLog(lines)
    expect(runs.map((item) => item.id)).toEqual(['a', 'b'])
    expect(runs[0].metrics).toEqual({ acc: 0.9 })
    expect(nextRunSeq(runs)).toBe(3)
    expect(nextRunSeq([])).toBe(1)
  })

  it('formats a citation with the commit', () => {
    expect(formatRunCitation({ seq: 3, commit: '40bda8d', dirty: false })).toBe('run #3, commit 40bda8d')
    expect(formatRunCitation({ seq: 4, commit: '40bda8d', dirty: true })).toBe('run #4, commit 40bda8d (未提交改动)')
    expect(formatRunCitation({ seq: 5 })).toBe('run #5')
  })

  it('hashes text deterministically', () => {
    expect(hashText('lr: 0.01')).toBe(hashText('lr: 0.01'))
    expect(hashText('lr: 0.01')).not.toBe(hashText('lr: 0.02'))
    expect(hashText('')).toHaveLength(8)
  })
})

describe('compareRuns', () => {
  it('aligns metrics and params across runs and lists differing rows first', () => {
    const comparison = compareRuns([
      run({ id: 'a', commit: 'aaa1111', metrics: { acc: 0.9, loss: 0.3 }, params: { lr: '0.01', seed: '1' } }),
      run({ id: 'b', commit: 'bbb2222', metrics: { acc: 0.95, loss: 0.3 }, params: { lr: '0.001', seed: '1' } }),
      run({ id: 'c', metrics: { f1: 0.8 }, params: { seed: '1' } })
    ])
    expect(comparison.runIds).toEqual(['a', 'b', 'c'])
    expect(comparison.commits).toEqual(['aaa1111', 'bbb2222', null])
    expect(comparison.metrics).toEqual([
      { key: 'acc', values: [0.9, 0.95, null], differs: true },
      { key: 'f1', values: [null, null, 0.8], differs: true },
      { key: 'loss', values: [0.3, 0.3, null], differs: true }
    ])
    expect(comparison.params).toEqual([
      { key: 'lr', values: ['0.01', '0.001', null], differs: true },
      { key: 'seed', values: ['1', '1', '1'], differs: false }
    ])
  })
})
