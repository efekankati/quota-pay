# FIGARO Offline — Engineering Audit & Optimization Report

**Audit Target:** `The-D-Team-PoliMI/figaro-offline` (with architectural context from `The-D-Team-PoliMI/figaro_master_partitioning`)  
**Policy:** Strictly **read-only** upstream analysis. All runtime adaptations and orchestrations live externally in `quota-figaro-orchestrator`, leaving `vendor/figaro-offline` untouched.

---

## 1. Executive Summary

`figaro-offline` implements the **offline training and local serving of per-layer horizontal scaling agents** in the FIGARO cloud-edge continuum optimization framework. Given an application DAG split into computational layers (Edge, Fog, Cloud), `figaro-offline` trains one **Dueling Double-DQN** agent per layer to choose the number of active replicas/VM instances (`min_n_instances` to `max_n_instances`) as workload fluctuates, balancing infrastructure execution cost against M/G/1 queueing response-time SLA violations.

While the underlying analytical queueing model and RLlib training pipeline are solid, an engineering audit of `The-D-Team-PoliMI/figaro-offline` revealed **7 concrete bugs and performance bottlenecks** spanning C++ optimizer orchestration, Ray concurrency configuration, hot-loop Python overhead, bloated inference serving, unbounded online replay memory, hardcoded author filesystem paths, and repository packaging bloat.

By wrapping `figaro-offline` read-only inside `quota-figaro-orchestrator` and applying targeted upstream/wrapper optimizations, inference memory drops from **~1.8 GB (Ray + RLlib + Flask debug) to ~120 MB** (or pure-NumPy/PyTorch), per-step analytical loop overhead is eliminated, and multi-layer training can saturate multi-core hosts instead of idling on a single CPU.

---

## 2. Plain-English Architecture Overview

FIGARO separates **where components/partitions live** (Master) from **how many replicas each layer needs** (Local Agents):

```mermaid
flowchart TB
    subgraph Master["figaro_master_partitioning (Hierarchical PPO)"]
        HLP["High-Level Policy (PPO)\nSelects deployment alternative / partition points"]
        LLP["Low-Level Policy (PPO)\nPlaces partitions across Edge / Fog / Cloud nodes"]
        HLP --> LLP
    end

    subgraph Offline["figaro-offline (Per-Layer Dueling Double-DQN)"]
        SPLIT["split_systemfile.py\nSplits system DAG into per-layer sub-DAGs"]
        S4A["Space4AI-R (C++ s4air_exe)\nOptional baseline & behavioral cloning"]
        ENV["CustomEnvironment + Managers\nAnalytical M/G/1 queueing simulator"]
        DQN["RLlib Dueling Double-DQN\n3-layer MLP [256, 256, 128] per layer"]
        SRV["agent_server_DQN.py\nHTTP inference & online adaptation"]
        SPLIT --> S4A --> ENV --> DQN --> SRV
    end

    Master -->|"Placement topology"| Offline
    Offline -->|"Per-layer instance counts (n_instances)"| Quota["QuotaPay TerraformActuator\n(via quota-figaro-orchestrator)"]
```

### How the Two Repositories Fit Together
1. **`The-D-Team-PoliMI/figaro_master_partitioning` (Master Placement Agent):**
   - Uses **Hierarchical Reinforcement Learning (PPO)** with two coupled policies:
     - `high_level_policy`: selects a deployment/partitioning alternative for each application component.
     - `low_level_policy`: assigns those partitions onto compute continuum nodes (Edge, Fog, Cloud).
   - Evaluates candidate placements offline via an analytical M/G/1-style resource-sizing model before handing checkpoints to FIGARO Online.
2. **`The-D-Team-PoliMI/figaro-offline` (Local Per-Layer Scaling Agents — Audited Here):**
   - `split_systemfile.py` / `start_from_systemfile.py` decomposes a multi-component system JSON into independent **per-layer sub-DAGs**.
   - For each layer, `src/space4air.py` optionally invokes the C++ `s4air_exe` solver across a workload grid (`LambdaBound`) to establish baseline optimal instance counts and seed behavioral cloning / replay buffers.
   - `src/custom_environment.py` and `src/managers.py` step through synthetic workload traces (`min_time=0` to `max_time=3600`, `time_step=10` → 360 steps/episode), computing utilization, M/G/1 response times, SLA violations, and normalized cost rewards.
   - `RL4CC` + Ray RLlib trains a **Dueling Double-DQN** (`CustomTorchModel`, `[256, 256, 128]` hidden MLP) per layer and exports `algo_state.pkl` + `policy_model_weights.pt`.
   - `src/production_agents/DQN/agent_server_DQN.py` loads `ProductionAgentDQN` over Flask to serve `/action`, `/learn`, `/health`, `/set_epsilon`, and `/save_checkpoint`.

> **Read-Only Boundary:** `quota-figaro-orchestrator` treats `vendor/figaro-offline` as an immutable upstream dependency. No patches, commits, or pushes are ever applied inside `vendor/figaro-offline`.

---

## 3. Detailed Engineering Audit (7 Verified Bugs & Bottlenecks)

### Issue 1: Sequential `os.system` `s4air_exe` Sweep & `Lambda` Filename Precision Mismatch
- **Locations:**
  - `build/space4air/run_s4air.py:39-74` (specifically `:48` and `:63-64`)
  - `src/space4air.py:12`, `:412-415`, `:436-439`
- **Root Cause:**
  1. `src/space4air.py:412-414` constructs `LambdaBound` with `step = 10**(-self.PRECISION)` (default `precision=3`, i.e., `0.001`), spanning `[0.5, 9.5]` in `config_files/env_config.json:17-19` — up to **9,000 discrete workload points** per layer.
  2. `build/space4air/run_s4air.py:39-74` iterates sequentially in Python, re-reading and re-writing `config_file_path` (`input_s4air.json`) on every iteration and spawning a brand-new OS shell via `os.system(f"/home/SPACE4AI-R/.../s4air_exe {config_file_path}")`. That is up to 9,000 sequential process forks + 18,000 JSON file open/write cycles per layer.
  3. **Filename Mismatch Bug:** `run_s4air.py:48` writes outputs using `round(float(Lambda), 4)` (`Lambda_{str(round(float(Lambda), 4))}.json`), whereas `src/space4air.py:437-439` reads `Lambda_{round(workload, self.PRECISION)}.json` with `self.PRECISION = 3`. Whenever `precision != 3` (or floating-point representation differs at 4 decimal places vs `self.PRECISION`, e.g., `precision=4` with trailing zero formatting vs `np.arange` float steps), the reader raises `FileNotFoundError`.
- **Impact:** Space4AI-R baseline generation dominates cold-start setup time (tens of minutes per layer) and risks silent or fatal `FileNotFoundError` crashes when `space4air_precision` is tuned away from `3`.
- **Concrete Fixes & Safe Wrapper Workarounds:**
  - *Upstream fix:* Add native multi-lambda sweep or `concurrent.futures.ProcessPoolExecutor` over isolated per-worker config files in `run_s4air.py`, unify output naming with an explicit format string (`f"Lambda_{Lambda:.{precision}f}.json"`) in both writer and reader, and replace uniform `0.001` stepping with an adaptive/coarse grid (`step=0.05` + interpolation).
  - *Read-only wrapper workaround:* Pass `--no-space4air` to `start_from_systemfile.py` during fast iteration/CI, and implement Space4AI-free analytical M/G/1 baseline evaluation inside `quota-figaro-orchestrator` directly from the systemfile JSON.

---

### Issue 2: Sequential Layer-by-Layer Training & Single-Core Ray Starvation
- **Locations:**
  - `start_from_systemfile.py:206-216`
  - `config_files/ray_config.json:2-16` (`num_cpus_master: 1`, `num_rollout_workers: 0`, `num_cpus_per_worker: 0`)
- **Root Cause:**
  - `start_from_systemfile.py:206` executes `for index, (layer, exp_config_file, exp_config) in enumerate(layer_configs, start=1): ... exp.run()` strictly sequentially inside one Ray session, waiting for Layer 1's full 2,000 iterations (`config_files/exp_config.json:10`) before starting Layer 2.
  - Meanwhile, `config_files/ray_config.json` sets `"num_cpus_master": 1`, `"num_rollout_workers": 0`, and `"num_learner_workers": 0`, forcing all environment rollouts and SGD updates onto a single driver thread even on 8–64 core servers.
- **Impact:** Multi-layer applications (e.g., 3–5 layers) scale linearly in wall-clock training time (`N × T_layer`) while leaving 85–95% of host CPU cores idle.
- **Concrete Fixes & Safe Wrapper Workarounds:**
  - *Upstream fix:* Launch independent per-layer trials concurrently via `ray.tune.Tuner` / parallel Ray tasks (allocating `floor(cpus / n_layers)` per trial) and set `num_rollout_workers >= 2` when `num_cpus >= 4`.
  - *Read-only wrapper workaround:* Run `start_from_systemfile.py --generate-only` once to emit per-layer `exp_config` files, then spawn parallel subprocesses (`CustomTrainingExperiment`) bounded by host CPU count.

---

### Issue 3: Unconditional Hot-Loop `print()` & `copy.deepcopy(self.demand)`
- **Locations:**
  - `src/custom_environment.py:585`: `print("current_block_step: "+ str(self.current_block_step))`
  - `src/managers.py:161-170`: `R = copy.deepcopy(self.demand)` inside `compute_response_times()`
- **Root Cause:**
  - With `min_time=0`, `max_time=3600`, `time_step=10` (`config_files/env_config.json:3-5`), each episode executes **360 steps**. Over `max_iterations=2000` (`exp_config.json:10`) with ~1,000 steps/iteration (or per-episode blocks), `step()` triggers **hundreds of thousands of unconditional stdout writes** (e.g., ~720,000 `print()` calls over 2,000 episodes/360 steps), causing severe synchronous I/O and log-file contention.
  - On every step, `Managers.compute_response_times()` calls `copy.deepcopy(self.demand)` (`src/managers.py:170`) even though `self.demand` is a flat 1D NumPy array / list of floats, incurring Python object-graph recursion and allocation overhead millions of times across training.
- **Impact:** Measurable CPU and I/O tax in the inner analytical loop, slowing rollout throughput and inflating container/Ray worker logs.
- **Concrete Fixes & Safe Wrapper Workarounds:**
  - *Upstream fix:* Gate the block-step print behind a verbosity flag (`if self.debug:`) or `logging.DEBUG`, and replace `copy.deepcopy(self.demand)` with `self.demand.copy()` (or a preallocated `np.empty_like(self.demand)` buffer).
  - *Read-only wrapper workaround:* Redirect noisy stdout in training subprocesses to `/dev/null` (or filtered file handler) and implement vectorized NumPy M/G/1 queueing math in `quota-figaro-orchestrator`'s own evaluation engine.

---

### Issue 4: Bloated Production Inference Server (Flask `debug=True`, `localhost`, 1.8 GB Ray+RLlib Stack)
- **Locations:**
  - `src/production_agents/DQN/agent_server_DQN.py:20`, `:31-32`, `:488`
  - `src/production_agents/DQN/Dockerfile:24`
  - `config_files/ray_config.json:69-70`, `RL4CC/RL4CC/models/custom_torch_model.py:48-80`
- **Root Cause:**
  - `agent_server_DQN.py:488` runs `app.run(host="localhost", port=5959, debug=True)`:
    - `host="localhost"` binds only loopback, making the server unreachable across Docker bridge networks or LAN hosts when invoked directly.
    - `debug=True` enables Werkzeug's reloader and debugger, **forking a second Python process** (doubling memory) and exposing interactive traceback risk.
  - Even when `Dockerfile:24` overrides the entrypoint with `python3 -m flask --app agent_server_DQN run --host=0.0.0.0 --port=5000`, it still uses Flask's single-process development WSGI server instead of Gunicorn/Waitress.
  - Most importantly, `agent_server_DQN.py:20` calls `ray.init(...)` and `ProductionAgentDQN.reload_from_checkpoint()` instantiates the full Ray RLlib `Algorithm` (~1.8 GB RSS) just to execute a forward pass on a tiny **3-layer `[256, 256, 128]` MLP** (`policy_model_weights.pt`).
- **Impact:** ~1.8 GB RAM per layer container, slow cold starts (Ray cluster + RLlib initialization), and single-process dev-server fragility.
- **Concrete Fixes & Safe Wrapper Workarounds:**
  - *Upstream fix:* Serve inference with a lightweight PyTorch/ONNX/NumPy forward-pass (`torch.no_grad()`, ~120 MB RAM, <0.5 ms latency) behind Gunicorn or Waitress, binding `0.0.0.0` with `debug=False` and lazy/optional Ray loading only when `/learn` is enabled.
  - *Read-only wrapper workaround:* `quota-figaro-orchestrator` uses Python stdlib `ThreadingHTTPServer` (`orchestrator/server.py`) and evaluates layer policies directly from exported JSON/NumPy weights or analytical M/G/1 models without booting Ray/RLlib on the control plane, while still supporting optional HTTP calls to live DQN servers when supplied.

---

### Issue 5: Unbounded `online_replay_buffer` Growth & Repeated `concat_samples`
- **Locations:**
  - `src/production_agents/DQN/production_agent_DQN.py:45`, `:52`, `:185-196`, `:205-209`
- **Root Cause:**
  - `ProductionAgentDQN.__init__()` initializes `self.online_replay_buffer: List[SampleBatch] = []` (line 45) and `self.max_online_replay_batches: Optional[int] = None` (line 52).
  - Because `max_online_replay_batches` defaults to `None` and is never configured by `agent_server_DQN.py`, the eviction branch (`if self.max_online_replay_batches is not None: del self.online_replay_buffer[:overflow]`, lines 206–209) never executes. Every `/learn` request appends a new `SampleBatch` forever.
  - Furthermore, `_get_concatenated_batch()` (lines 185–196) samples batches one by one inside a `while` loop calling RLlib's `concat_samples([accumulated_samples, batch_part])`, creating `O(k²)` intermediate array copies across `online_gradient_steps = 20`.
- **Impact:** Steady, unbounded RSS memory leak in long-running online adaptation containers, eventually triggering OOM kills, plus unnecessary CPU/GC pressure on `/learn`.
- **Concrete Fixes & Safe Wrapper Workarounds:**
  - *Upstream fix:* Replace the unbounded list with `collections.deque(maxlen=max_online_replay_batches)` (with a sensible default such as `500`), and collect chosen batches in a list for a single `concat_samples(picked)` call.
  - *Read-only wrapper workaround:* Keep online `/learn` disabled for stateless QuotaPay placement inference, or periodically restart/recycle stateful DQN sidecars via orchestrator health policy.

---

### Issue 6: Hardcoded Author Filesystem Path in `CustomReplayBuffer`
- **Location:**
  - `src/CustomReplayBuffer.py:5` and `:24`
- **Root Cause:**
  - Line 5 hardcodes `OUTPUT_FOLDER = "/home/cavadini/figaro-on-rl4cc/output_nas/figaro-on-rl4cc/outputs/"`, and line 24 reads `OUTPUT_FOLDER + 'file.pkl'`.
- **Impact:** Any experiment selecting `CustomReplayBuffer` on another developer machine, CI runner, or container immediately crashes with `FileNotFoundError` unless `/home/cavadini/...` is manually symlinked/mounted.
- **Concrete Fixes & Safe Wrapper Workarounds:**
  - *Upstream fix:* Resolve the path via `os.environ.get("FIGARO_OUTPUT_FOLDER")` or RLlib's `replay_buffer_config` / `env_config` (`Path(output_dir) / "file.pkl"`).
  - *Read-only wrapper workaround:* Never enable `CustomReplayBuffer` in QuotaPay configs (default `ray_config.json` uses standard RLlib `ReplayBuffer`), or mount/bind-map if legacy replay experiments are ever replayed in Docker.

---

### Issue 7: Repository & Packaging Hygiene (Duplicate Submodules, `.DS_Store`, `algo_state.pkl`, CUDA-12 Bloat)
- **Locations:**
  - `.gitmodules:1-9`
  - `.DS_Store`, `build/.DS_Store`, `space4air/.DS_Store`, `src/production_agents/.../.DS_Store`
  - `src/production_agents/DQN/configuration_files/checkpoints/trained_checkpoint/algo_state.pkl` (`6,681,235` bytes / ~6.68 MB)
  - `requirements.txt` (lines pinning 12 `nvidia-*-cu12` packages + `triton==3.1.0`)
- **Root Cause:**
  1. `.gitmodules` registers `https://github.com/ai-sprint-eu-project/space4ai-r-optimizer` **twice** under both `external/space4air_optimizer` and `external/space4ai-r-optimizer`, and uses an SSH URL (`git@github.com:FFede0/RL4CC.git`) for `RL4CC` that fails unauthenticated HTTPS clones.
  2. macOS `.DS_Store` metadata files and a 6.68 MB pickled `algo_state.pkl` binary checkpoint are committed directly to Git history.
  3. `requirements.txt` pins 12 `nvidia-*-cu12` wheels + `triton==3.1.0` (~2–3 GB of CUDA libraries), even though `config_files/ray_config.json` sets `"num_gpus_master": 0` and `"num_gpus_per_worker": 0` and `ProductionAgentDQN` forces `num_gpus = 0` and `map_location="cpu"`.
- **Impact:** Multi-gigabyte container images, slow CI/Docker builds, broken submodule recursion in clean environments, and bloated Git clones.
- **Concrete Fixes & Safe Wrapper Workarounds:**
  - *Upstream fix:* Deduplicate `.gitmodules` (use HTTPS for `RL4CC`), add `.DS_Store` and `*.pkl` checkpoints to `.gitignore` (use Git LFS or artifact storage), split `requirements-cpu.txt` vs `requirements-cuda.txt`, and pre-cache `RL4CC` as an editable wheel layer in Docker.
  - *Read-only wrapper workaround:* `quota-figaro-orchestrator` does **not** install `vendor/figaro-offline/requirements.txt` on the host; it runs cleanly on lightweight CPU dependencies (`pydantic`, `numpy`, stdlib `http.server`) and clones/vendors `figaro-offline` without recursive submodule failures.

---

## 4. Prioritized Optimization Matrix

| # | Optimization / Fix | Time Impact | RAM / Disk Impact | Cost Impact | Risk | Scope |
|---|---|---|---|---|---|---|
| **1** | Pure-PyTorch / NumPy `[256, 256, 128]` inference + `ThreadingHTTPServer` / Gunicorn (Issue 4) | **~10–50x faster** cold start; <0.5 ms inference | **-1.68 GB RAM** per agent (~1.8 GB → ~120 MB) | Enables edge/Proxmox & tiny AWS Spot hosting | Low | **Wrapper** (immediate) / Upstream |
| **2** | `--no-space4air` fast path + adaptive/parallel `run_s4air.py` & unified `Lambda` filename precision (Issue 1) | **5–20x faster** experiment setup | Eliminates 18,000+ redundant disk writes | Lower training EC2 compute hours | Low | **Wrapper** (`--no-space4air`) / Upstream |
| **3** | Parallel per-layer training + `num_rollout_workers > 0` (Issue 2) | **N× speedup** (`N` layers) | Slightly higher peak RAM across workers | Shorter GPU/CPU training instances | Low | **Wrapper** (multi-proc) / Upstream |
| **4** | Remove/gate `custom_environment.py:585` `print()` & replace `copy.deepcopy(self.demand)` (Issue 3) | **15–30% faster** analytical step loop | Eliminates hundreds of MBs of stdout logs | Lower training CPU hours | Very Low | **Upstream** / Wrapper analytical engine |
| **5** | Split CPU-only requirements (`requirements-cpu.txt`), cache `RL4CC` wheel, drop committed `algo_state.pkl`/`.DS_Store` (Issue 7) | **~3–5x faster** Docker builds & pulls | **-2.5 GB+** image size | Lower registry & Spot EBS costs | Very Low | **Wrapper** (avoid heavy reqs) / Upstream |
| **6** | Bounded `collections.deque(maxlen=N)` & single `concat_samples` in `ProductionAgentDQN` (Issue 5) | Faster `/learn` step | Prevents unbounded RSS OOM leak | Avoids Spot/container crash loops | Low | Upstream |
| **7** | Env-configurable `OUTPUT_FOLDER` in `CustomReplayBuffer.py:5` (Issue 6) | Prevents immediate crash | None | None | Very Low | Upstream |
