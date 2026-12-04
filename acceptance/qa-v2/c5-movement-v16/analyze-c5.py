import json
import math
import pathlib
import statistics

root = pathlib.Path(__file__).resolve().parent
read = lambda filename: json.loads((root / filename).read_text())
target_marks = (0.05, 0.10, 0.25)
expected_height_markers = {6: 0.451, 12: 0.804, 18: 1.059, 24: 1.216, 30: 1.275,
                           36: 1.236, 42: 1.099, 48: 0.864, 54: 0.531}

def summarize(raw):
    if raw.get('failure'):
        return { 'label': raw['label'], 'failure': raw['failure'] }
    diag = raw['diagnostics']
    obs = diag['frames']
    keys = diag['keys']
    initial = raw['start']['observation']['player']
    ending = diag['end']['player']
    ring = diag['input']['samples']
    sim_input = {s['simTick']:s['buttons'] for s in ring}
    first_code = 'Space' if raw['group']=='J' else 'KeyW'
    primary_mask = 16 if raw['group']=='J' else 1
    first_edge = next(k for k in keys if k['code'] == first_code and k['event'] == 'keydown')
    dom_edge = [dict(e, relativeMs=e['timestamp']-diag['startTime']) for e in keys]
    had_focus = all(f['focus'] and f['visibility']=='visible' for f in obs) and not diag['states']
    ordinary_keys = all(k['trusted'] and k['target'] == 'world' and k['focus'] for k in keys)
    starts = [tick for tick, mask in sim_input.items() if mask & primary_mask]
    if not starts:
        return {'label':raw['label'], 'failure':'No matching accepted input ticks', 'domEdges':dom_edge}
    down = min(starts)
    up = max(starts)+1
    idle_before_edge = [f for f in obs if f['readAt'] <= first_edge['timestamp']]
    trace = {}
    for frame in obs:
        trace.setdefault(frame['obsTick'],frame)
    known = sorted(t for t in trace if isinstance(t,int))
    interval = lambda b,e:[t for t in known if b<=t<=e]
    missing = lambda b,e:[t for t in range(b,e+1) if t not in trace]
    distinct = len(known)
    water_or_obstacle = any(o.get('blocked') or o.get('renderError') for o in obs)
    yaw = raw['start']['observation']['humanoid']['characterYaw']
    facing = lambda x,z:(-math.sin(yaw)*x-math.cos(yaw)*z)
    lateral = lambda x,z:(math.cos(yaw)*x-math.sin(yaw)*z)
    along_from_spawn = lambda val:facing(val['x']-initial['x'],val['z']-initial['z'])
    lateral_from_spawn = lambda val:lateral(val['x']-initial['x'],val['z']-initial['z'])
    along_between = lambda a,b:facing(b['x']-a['x'],b['z']-a['z'])
    current_model_posts = len(raw['requests']['modelPosts'])
    irreconcilable = not (had_focus and ordinary_keys and len(idle_before_edge)>0 and valid_ring(ring) and len(obs)>0 and not water_or_obstacle)
    net_drift = lateral_from_spawn(ending)
    stage = {
        'label':raw['label'],'focusAndVisibility':had_focus, 'trustedCanvasKeys':ordinary_keys,
        'start':initial,'end':ending,'baselineYawRadians':yaw,
        'ringFirst':ring[0]['simTick'],'ringLast':ring[-1]['simTick'],'inputRingConsecutive':valid_ring(ring),
        'renderObservations':len(obs), 'distinctObservationTicks':distinct, 'renderedFrameIdSemantics':'latestFrame.frameId does not advance with movement',
        'modelPostsBlocked':current_model_posts,'otherRequestsBlocked':len(raw['requests']['blockedExternal']),
        'observedBlockingOrRenderError':water_or_obstacle,'browserPageErrors':raw['issues']['errors'],
        'domEdges':dom_edge, 'downTick':down, 'primaryInputTicks':starts, 'lastPressedTick':up-1,'driftM':net_drift,
        'invalid':irreconcilable
    }
    if raw['group']=='J':
        begun = interval(down,down+120)
        airborne = [t for t in begun if not trace[t]['grounded']]
        if not airborne:
            return dict(stage,failure='No observed airborne position')
        first_air = min(airborne)
        apex=max(airborne,key=lambda t:trace[t]['y'])
        land=next((tick for tick in begun if tick>apex and trace[tick]['grounded']),None)
        candidates=airborne[:]
        max_h=trace[apex]['y']-initial['y'];
        pair_y = [((t-(down-1))/60,trace[t]['y']-initial['y']) for t in candidates]
        t2=sum(t*t for t,h in pair_y)
        t3=sum(t**3 for t,h in pair_y)
        t4=sum(t**4 for t,h in pair_y)
        ty=sum(t*h for t,h in pair_y)
        t2y=sum(t*t*h for t,h in pair_y)
        det=t2*t4-t3*t3
        v0=(ty*t4-t2y*t3)/det
        g=-2*(t2*t2y-t3*ty)/det
        markers=[]
        for n, expected in expected_height_markers.items():
            intended=down-1+n
            picked=min(airborne,key=lambda t:abs(t-intended))
            markers.append({
                'targetTick':intended,'useTick':picked if abs(picked-intended)<=1 else None,
                'offsetTicks':picked-intended,
                'heightM':trace[picked]['y']-initial['y'] if abs(picked-intended)<=1 else None,
                'refHeightM':expected,
                'absErrorM':abs(trace[picked]['y']-initial['y']-expected) if abs(picked-intended)<=1 else None
            })
        return dict(stage,
            initialFreshPreLiftPoseTicks=[t for t in known if down-2<=t<down],
            observedFirstAirTick=first_air, firstAirHeightM=trace[first_air]['y']-initial['y'],
            domSpaceHoldMs=dom_edge[1]['relativeMs']-dom_edge[0]['relativeMs'],
            landingObservedTick=land, landingTimeS=(land-(down-1))/60 if land else None,
            resetHeightDeltaM=trace[land]['y']-initial['y'] if land else None,
            apexTick=apex, apexTimeS=(apex-(down-1))/60, apexHeightM=max_h,
            apexNearbyMissing=missing(apex-1,apex+1),
            jumpScreen='PASS' if 1.245<=max_h<=1.305 else 'FAIL',
            entireJumpMissingTicks=missing(down,land) if land else None,
            heightMarkers=markers,
            maxAbsoluteHeightErrorM=max(m['absErrorM'] for m in markers if m['absErrorM'] is not None),
            effectiveGravityFit=g, fittedInitialContinuousV0=v0,
            maxPlanarDisplacementM=max(math.hypot(f['x']-initial['x'],f['z']-initial['z']) for f in obs)
        )

    steady_ticks=interval(down-1+108,down-1+168)
    if len(steady_ticks)<2: return dict(stage,failure='Not enough observed motion points in steady window')
    a,b=steady_ticks[0],steady_ticks[-1]
    speed=along_between(trace[a],trace[b])*60/(b-a)
    first_accepted_release=up
    release_pose=trace.get(first_accepted_release)
    last_pressed_pose=trace.get(up-1)
    acceleration=[]
    for seconds in target_marks:
        expected_tick=down-1+round(seconds*60)
        hits=interval(expected_tick-1,expected_tick+1)
        actual=min(hits,key=lambda t:abs(t-expected_tick)) if hits else None
        acceleration.append({'targetRelativeS':seconds,'targetTick':expected_tick,'usedTick':actual,
            'forwardM':along_from_spawn(trace[actual]) if actual else None,
            'averageSpeedFromStartMps':along_from_spawn(trace[actual])*60/(actual-(down-1)) if actual else None})
    shift_mask={'SL':32,'SR':64}.get(raw['group'])
    shift_only=[t for t,mask in sim_input.items() if mask==shift_mask and t<down] if shift_mask else []
    release_marks=[]
    for seconds in target_marks:
        expected_tick=up+round(seconds*60)
        fresh=trace.get(expected_tick)
        release_marks.append({'targetRelativeS':seconds,'targetTick':expected_tick,
            'fresh':fresh is not None,'forwardM':along_from_spawn(fresh) if fresh else None})
    support_delta=max(abs(f['y']-initial['y']) for f in obs)
    return dict(stage, speedMps=speed,forwardM=along_from_spawn(ending),
        steadyTicks=[a,b],acceptedReleaseTick=up, heldTicks=len(starts),
        shiftOnlyTicks=shift_only, shiftOnlyLatestObservedForwardM=along_from_spawn(idle_before_edge[-1]) if shift_only else None,
        maxObservedSupportHeightDeltaM=support_delta,observedAllGrounded=all(f['grounded'] for f in obs),
        accelApproach=acceleration,preReleaseToFinalM=along_between(last_pressed_pose,ending) if last_pressed_pose else None,
        firstUnpressedToFinalM=along_between(release_pose,ending) if release_pose else None,
        releasedPoseTick=release_pose['obsTick'] if release_pose else None, 
        rawPostReleaseMarkers=release_marks,missingPosesWhileHeld=missing(down,up-1),
        directionAndSideDriftPass=along_from_spawn(ending)>0 and abs(net_drift)<=0.05,
        safeGroundCondition=support_delta<=0.02,
        speedBandPass=(4.90<=speed<=5.10) if raw['group']=='F' else (1.15<=speed<=1.25),
        distanceBoundPass=(0<along_from_spawn(ending)<=15.15) if raw['group']=='F' else None)

def valid_ring(ring):
    return all(b['simTick'] - a['simTick'] == 1 for a,b in zip(ring,ring[1:]))

series=[summarize(read(f'{group}-{trial}.json')) for trial in range(1,4) for group in ('F','J','SL','SR')
        if (root / f'{group}-{trial}.json').exists()]
pairs=[]
for i in range(1,4):
    sample = {s['label'][0:-2]:s for s in series if s['label'].endswith(f'-{i}') and 'speedMps' in s}
    if all(key in sample for key in ('F','SL','SR')):
        f,l,r=(sample[key]['speedMps'] for key in ('F','SL','SR'))
        pairs.append({'trial':i, 'F':f, 'SL':l, 'SR':r, 'SLDivideF':l/f, 'SRDivideF':r/f, 'differenceMps':abs(l-r),
                      'shiftBandPass':f>max(l,r) and abs(l-r)<=0.05})
(root/'measurement-summary.json').write_text(json.dumps({'series':series,'pairs':pairs},ensure_ascii=False,indent=2)+'\n')
for s in series:
    if 'failure' in s: print(s['label'],s['failure']); continue
    if 'speedMps' in s:
        print(s['label'], 'speed', round(s['speedMps'],6), 'distance',round(s['forwardM'],6),
          'drift',round(s['driftM'],7), 'heightMax',round(s['maxObservedSupportHeightDeltaM'],7),
          'releaseMove',s['preReleaseToFinalM'], 'heldTicks',s['heldTicks'], 'missedPoses',len(s['missingPosesWhileHeld']),
          'ground',s['observedAllGrounded'],'invalid',s['invalid'])
    else:
        print(s['label'], 'apex m/s',s['apexHeightM'],s['apexTimeS'],'land',s['landingTimeS'],
         'g',s['effectiveGravityFit'],'v0',s['fittedInitialContinuousV0'], 'worst error',s['maxAbsoluteHeightErrorM'],
         'jump samples missing',len(s['entireJumpMissingTicks']),'apex missing',s['apexNearbyMissing'],'invalid',s['invalid'])
print('pairs',pairs)
