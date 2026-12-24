import { useState, useEffect, useLayoutEffect, useRef, useCallback, Fragment } from 'react';
import AgentDashboard from './AgentDashboard';
import MessageBubble from './MessageBubble';
import FloatingPanel from './FloatingPanel';
import StartCards from './StartCards';
import { nextSteps, placeholderAt } from '../utils/features';

const TAB_LABELS = { PRIVATE: '개인 공간', TEAM: '팀 워크스페이스', LOG: '워크플로우' };

function InternalDivider({ onMouseDown }) {
  const [hovered, setHovered] = useState(false);
  return (
    <div
      onMouseDown={onMouseDown}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        width: '5px', flexShrink: 0, cursor: 'col-resize',
        backgroundColor: hovered ? 'rgba(0,0,0,0.2)' : 'rgba(0,0,0,0.05)',
        transition: 'background-color 0.2s',
      }}
    />
  );
}

function PanelSlot({
  panel, isActive, isOnly, agentKey, flexValue,
  onFocus, onTabChange, onSplit, onFloat, onClose, onFloatTab,
  privateMessages, messages, agentLogs, agentList,
  handleShareToTeam, handleFeedback,
  isStreaming, currentTrace, logEndRef,
  panelCanvases, onToggleCanvas,
  isGraphOpen, onToggleGraph,
  teamChannelMode,
  clarifyCard = null, onPick,
}) {
  const { id, tab } = panel;
  const endRef = useRef(null);
  const pressTimerRef = useRef(null);
  const pressingTabRef = useRef(null);
  const longPressedRef = useRef(false);
  const isPrivate = tab === 'PRIVATE';

  const startLongPress = (t) => {
    longPressedRef.current = false;
    pressingTabRef.current = t;
    pressTimerRef.current = setTimeout(() => {
      longPressedRef.current = true;
      onFloatTab(pressingTabRef.current);
    }, 300);
  };
  const cancelLongPress = () => {
    clearTimeout(pressTimerRef.current);
    pressTimerRef.current = null;
  };
  const msgList = isPrivate ? privateMessages : messages;
  const lastMsg = msgList[msgList.length - 1];
  const steps = !isStreaming && !clarifyCard && lastMsg?.sender === 'ai'
    ? nextSteps(msgList[msgList.length - 2]?.text, lastMsg.text) : [];
  const hasClarify = !!clarifyCard;

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'auto' });
  }, [messages, privateMessages, agentLogs, tab, hasClarify]);

  return (
    <div
      onClick={() => onFocus(id)}
      style={{
        flex: flexValue, display: 'flex', flexDirection: 'column', minWidth: 0,
        borderLeft: isActive && !isOnly ? '2px solid rgba(59,130,246,0.75)' : '2px solid transparent',
        boxShadow: isActive && !isOnly ? 'inset 22px 0 24px rgba(59,130,246,0.1)' : 'none',
      }}
    >
      {/* Panel header */}
      <div style={{
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        padding: '10px 20px', backgroundColor: '#fafafa', borderBottom: '1px solid #eee',
        flexShrink: 0,
      }}>
        <div style={{ display: 'flex', gap: '2px', minWidth: 0, overflow: 'hidden' }}>
          {Object.entries(TAB_LABELS).map(([t, label]) => (
            <button
              key={t}
              onMouseDown={() => startLongPress(t)}
              onMouseUp={cancelLongPress}
              onMouseLeave={cancelLongPress}
              onClick={(e) => {
                e.stopPropagation();
                cancelLongPress();
                if (longPressedRef.current) { longPressedRef.current = false; return; }
                onTabChange(id, t);
              }}
              style={{
                fontSize: '13px', padding: '5px 12px', borderRadius: '6px', cursor: 'pointer',
                border: 'none', whiteSpace: 'nowrap', flexShrink: 0,
                background: tab === t ? '#111' : 'transparent',
                color: tab === t ? '#fff' : '#888',
                fontWeight: tab === t ? '700' : '500',
                transition: 'all 0.15s',
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <div style={{ display: 'flex', gap: '4px', alignItems: 'center', flexShrink: 0, whiteSpace: 'nowrap' }}>
          {(tab === 'PRIVATE' || tab === 'TEAM') && (() => {
            const open = panelCanvases?.[tab]?.isOpen;
            return (
              <>
                <button
                  onClick={(e) => { e.stopPropagation(); onFocus(id); onToggleCanvas(tab); }}
                  title={open ? '캔버스 닫기' : '캔버스 열기'}
                  style={{
                    background: open ? '#333' : '#2196f3', color: '#fff',
                    border: 'none', borderRadius: '4px', cursor: 'pointer',
                    fontSize: '11px', padding: '3px 9px', fontWeight: 'bold',
                    transition: 'background 0.2s',
                  }}
                >캔버스</button>
                <button
                  onClick={(e) => { e.stopPropagation(); onToggleGraph?.(); }}
                  title={isGraphOpen ? '지식 그래프 닫기' : '지식 그래프 열기'}
                  style={{
                    background: isGraphOpen ? '#064e3b' : '#065f46', color: '#6ee7b7',
                    border: 'none', borderRadius: '4px', cursor: 'pointer',
                    fontSize: '11px', padding: '3px 9px', fontWeight: 'bold',
                    transition: 'background 0.2s',
                  }}
                >🕸️ 그래프</button>
              </>
            );
          })()}
          <button
            onClick={(e) => { e.stopPropagation(); onSplit(id); }}
            title="분할 보기"
            style={{ background: 'none', border: '1px solid #ddd', borderRadius: '4px', cursor: 'pointer', fontSize: '14px', padding: '2px 7px', color: '#666' }}
          >⊞</button>
          {!isOnly && (
            <>
              <button
                onClick={(e) => { e.stopPropagation(); onFloat(id); }}
                title="분리 창으로 띄우기"
                style={{ background: 'none', border: '1px solid #ddd', borderRadius: '4px', cursor: 'pointer', fontSize: '14px', padding: '2px 7px', color: '#666' }}
              >⤢</button>
              <button
                onClick={(e) => { e.stopPropagation(); onClose(id); }}
                title="패널 닫기"
                onMouseEnter={e => e.currentTarget.style.color = '#e53e3e'}
                onMouseLeave={e => e.currentTarget.style.color = '#999'}
                style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '14px', padding: '2px 7px', color: '#999', transition: 'color 0.15s' }}
              >✕</button>
            </>
          )}
        </div>
      </div>

      {/* Content */}
      {tab === 'LOG' ? (
        <div className="dark-scroll" style={{ flex: 1, overflow: 'auto', minHeight: 0, backgroundColor: '#09090f', paddingBottom: '90px' }}>
          <AgentDashboard
            key={agentKey}
            agentLogs={agentLogs}
            isStreaming={isStreaming}
            currentTrace={currentTrace}
            logEndRef={logEndRef}
            customAgentList={agentList.filter(a => !a._builtin)}
          />
        </div>
      ) : (
        <div className="chat-scroll" style={{ flex: 1, overflowY: 'auto', padding: `20px 30px ${tab === 'TEAM' && teamChannelMode === 'CHAT' ? '145px' : '90px'}`, display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {msgList.length === 0 && (
            !isPrivate && teamChannelMode === 'CHAT'
              ? <p style={{ textAlign: 'center', marginTop: '80px', color: '#767676', fontSize: '14px' }}>팀원끼리 이야기하는 방이에요. 첫 인사를 남겨 보세요.</p>
              : <StartCards isPrivate={isPrivate} onPick={onPick} />
          )}
          {msgList.map((msg, idx) => (
            <MessageBubble
              key={idx} msg={msg} prevMsg={msgList[idx - 1]}
              handleShareToTeam={handleShareToTeam} handleFeedback={handleFeedback}
              isPrivate={isPrivate} isLastMsg={idx === msgList.length - 1}
              isStreaming={isStreaming} currentTrace={currentTrace}
            />
          ))}
          {steps.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' }}>
              <span style={{ fontSize: '12px', color: '#767676' }}>이어서</span>
              {steps.map(t => <button key={t} className="next-step" onClick={() => onPick(t)}>{t}</button>)}
            </div>
          )}
          {/* 되묻기 카드: 대화 흐름 안, 마지막 답 아래에 (입력창 위를 덮지 않게) */}
          {clarifyCard}
          <div ref={endRef} />
        </div>
      )}
    </div>
  );
}

function AgentDropdown({ selectedAgentId, setSelectedAgentId, agentList }) {
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef(null);

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) setIsOpen(false);
    };
    if (isOpen) document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen]);

  const builtinOptions = [
    { value: '', label: 'Dati (자동)' },
    { value: 'general_agent', label: '일반 대화' },
    { value: 'expert_agent', label: '전문 분석' },
    { value: 'coding_math_agent', label: '코딩 / 수학' },
    { value: 'records_agent', label: '내 기록' },
    { value: 'local_test', label: '로컬 테스트', isLocal: true },
    { value: 'pure_llm',   label: '순수 LLM',   isLocal: true },
  ];

  const selectedLabel =
    builtinOptions.find(o => o.value === selectedAgentId)?.label ||
    agentList.find(a => a.id === selectedAgentId)?.name ||
    'Dati (자동)';

  const itemStyle = (isSelected) => ({
    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
    width: '100%', padding: '9px 12px', borderRadius: '8px',
    border: 'none', background: isSelected ? '#f0f0f0' : 'transparent',
    cursor: 'pointer', fontSize: '13px', color: '#111', textAlign: 'left',
    fontWeight: isSelected ? '700' : '500', transition: 'background 0.1s', boxSizing: 'border-box',
  });

  return (
    <div ref={dropdownRef} style={{ position: 'relative', flexShrink: 0 }}>
      <button
        onClick={() => setIsOpen(o => !o)}
        onMouseEnter={e => e.currentTarget.style.borderColor = '#bbb'}
        onMouseLeave={e => e.currentTarget.style.borderColor = '#e0e0e0'}
        style={{
          display: 'flex', alignItems: 'center', gap: '7px',
          padding: '8px 14px', borderRadius: '20px',
          border: '1.5px solid #e0e0e0', background: '#fff',
          cursor: 'pointer', fontSize: '13px', fontWeight: '600', color: '#111',
          whiteSpace: 'nowrap', transition: 'border-color 0.15s',
        }}
      >
        <span style={{ fontSize: '13px', color: '#6366f1' }}>✦</span>
        {selectedLabel}
        <svg width="10" height="10" viewBox="0 0 10 10" style={{ transform: isOpen ? 'rotate(180deg)' : 'none', transition: 'transform 0.15s', flexShrink: 0 }}>
          <path fill="#999" d="M5 7L1 3h8z" />
        </svg>
      </button>

      {isOpen && (
        <div style={{
          position: 'absolute', bottom: 'calc(100% + 8px)', left: 0,
          backgroundColor: '#fff', border: '1px solid #ebebeb',
          borderRadius: '14px', boxShadow: '0 8px 32px rgba(0,0,0,0.12)',
          minWidth: '200px', zIndex: 100, padding: '8px',
        }}>
          <div style={{ fontSize: '11px', fontWeight: '700', color: '#bbb', padding: '4px 12px 6px', letterSpacing: '0.5px' }}>기본 에이전트</div>
          {builtinOptions.filter(o => !o.isLocal).map(opt => (
            <button
              key={opt.value}
              onClick={() => { setSelectedAgentId(opt.value); setIsOpen(false); }}
              onMouseEnter={e => { if (selectedAgentId !== opt.value) e.currentTarget.style.background = '#fafafa'; }}
              onMouseLeave={e => { if (selectedAgentId !== opt.value) e.currentTarget.style.background = 'transparent'; }}
              style={itemStyle(selectedAgentId === opt.value)}
            >
              <span>{opt.label}</span>
              {selectedAgentId === opt.value && <span style={{ fontSize: '11px', color: '#6366f1', fontWeight: '700' }}>✓</span>}
            </button>
          ))}
          <div style={{ height: '1px', backgroundColor: '#f0f0f0', margin: '6px 0' }} />
          <div style={{ fontSize: '11px', fontWeight: '700', color: '#bbb', padding: '4px 12px 6px', letterSpacing: '0.5px' }}>개발 / 테스트</div>
          {builtinOptions.filter(o => o.isLocal).map(opt => (
            <button
              key={opt.value}
              onClick={() => { setSelectedAgentId(opt.value); setIsOpen(false); }}
              onMouseEnter={e => { if (selectedAgentId !== opt.value) e.currentTarget.style.background = '#fafafa'; }}
              onMouseLeave={e => { if (selectedAgentId !== opt.value) e.currentTarget.style.background = 'transparent'; }}
              style={{ ...itemStyle(selectedAgentId === opt.value), color: selectedAgentId === opt.value ? '#111' : '#888' }}
            >
              <span>🖥 {opt.label}</span>
              {selectedAgentId === opt.value && <span style={{ fontSize: '11px', color: '#6366f1', fontWeight: '700' }}>✓</span>}
            </button>
          ))}

          {agentList.length > 0 && (
            <>
              <div style={{ height: '1px', backgroundColor: '#f0f0f0', margin: '6px 0' }} />
              <div style={{ fontSize: '11px', fontWeight: '700', color: '#bbb', padding: '4px 12px 6px', letterSpacing: '0.5px' }}>나의 에이전트</div>
              {agentList.map(agent => (
                <button
                  key={agent.id}
                  onClick={() => { setSelectedAgentId(agent.id); setIsOpen(false); }}
                  onMouseEnter={e => { if (selectedAgentId !== agent.id) e.currentTarget.style.background = '#fafafa'; }}
                  onMouseLeave={e => { if (selectedAgentId !== agent.id) e.currentTarget.style.background = 'transparent'; }}
                  style={itemStyle(selectedAgentId === agent.id)}
                >
                  <span>{agent.name}</span>
                  {selectedAgentId === agent.id && <span style={{ fontSize: '11px', color: '#6366f1', fontWeight: '700' }}>✓</span>}
                </button>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}

const getPanelState = () => {
  try { return JSON.parse(sessionStorage.getItem('dativus_panel_state') || 'null') || {}; }
  catch { return {}; }
};

let _nextId = 2;

export default function ChatArea({
  currentTab, setCurrentTab,
  panelCanvases, onToggleCanvas,
  isGraphOpen, onToggleGraph,
  privateMessages, messages, agentLogs,
  chatEndRef, logEndRef,
  handleShareToTeam, handleFeedback,
  selectedAgentId, setSelectedAgentId, agentList,
  input, setInput, handleSendMessage,
  clarifyData, onClarifySubmit, onClarifyCancel,
  isStreaming, currentTrace, currentRoute = '',
  teamChannelMode = 'AI',
}) {
  const [selectedOptions, setSelectedOptions] = useState([]);
  const [clarifyOther, setClarifyOther] = useState('');
  const [agentKey, setAgentKey] = useState(0);
  const bumpAgentKey = () => setAgentKey(k => k + 1);

  // Panel state — sessionStorage에서 복원
  const [panels, setPanels] = useState(() => {
    const s = getPanelState();
    if (s.nextId) _nextId = Math.max(2, s.nextId);
    return s.panels || [{ id: 1, tab: currentTab }];
  });
  const [panelFlexes, setPanelFlexes] = useState(() => getPanelState().panelFlexes || [1]);
  const [floatingPanels, setFloatingPanels] = useState(() => getPanelState().floatingPanels || []);
  const [activePanelId, setActivePanelId] = useState(() => getPanelState().activePanelId || 1);

  const panelFlexesRef = useRef(panelFlexes);
  useEffect(() => { panelFlexesRef.current = panelFlexes; }, [panelFlexes]);

  // 패널 상태 변경 시 sessionStorage 저장
  useEffect(() => {
    try {
      sessionStorage.setItem('dativus_panel_state', JSON.stringify(
        { panels, panelFlexes, floatingPanels, activePanelId, nextId: _nextId }
      ));
    } catch {}
  }, [panels, panelFlexes, floatingPanels, activePanelId]);

  // 복원 시 currentTab 동기화
  useEffect(() => {
    const s = getPanelState();
    if (s.panels && s.activePanelId) {
      const active = s.panels.find(p => p.id === s.activePanelId);
      if (active) setCurrentTab(active.tab);
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // 사이드바에서 방을 고르면 보고 있는 패널도 그 탭으로 바꾼다.
  // 화면은 개인 공간인데 글은 팀 방으로 가는 일(또는 그 반대)을 막는다
  const syncedTabRef = useRef(currentTab);
  useEffect(() => {
    if (syncedTabRef.current === currentTab) return;
    syncedTabRef.current = currentTab;
    setPanels(prev => prev.map(p => p.id === activePanelId && p.tab !== currentTab ? { ...p, tab: currentTab } : p));
  }, [currentTab, activePanelId]);

  const containerRef = useRef(null);

  useEffect(() => {
    setSelectedOptions([]);
    setClarifyOther('');
  }, [clarifyData]);

  useEffect(() => {
    if (!clarifyData) return;
    const handleGlobalEnter = (e) => {
      if (e.key !== 'Enter' || e.shiftKey) return;
      if (e.target.classList.contains('clarify-other-input')) return;
      if (e.target.classList.contains('chat-input')) return;   // 입력창에서 친 Enter는 새 질문
      if (selectedOptions.length > 0 || clarifyOther.trim()) {
        bumpAgentKey();
        onClarifySubmit(selectedOptions, clarifyOther);
        setSelectedOptions([]);
        setClarifyOther('');
      }
    };
    document.addEventListener('keydown', handleGlobalEnter);
    return () => document.removeEventListener('keydown', handleGlobalEnter);
  }, [clarifyData, selectedOptions, clarifyOther, onClarifySubmit]);

  // Panel management
  const handlePanelFocus = (panelId) => {
    setActivePanelId(panelId);
    const panel = panels.find(p => p.id === panelId);
    if (panel) setCurrentTab(panel.tab);
  };

  const handlePanelTabChange = (panelId, newTab) => {
    setPanels(prev => prev.map(p => p.id === panelId ? { ...p, tab: newTab } : p));
    if (panelId === activePanelId) setCurrentTab(newTab);
  };

  const handleSplitPanel = (panelId) => {
    const panel = panels.find(p => p.id === panelId);
    const otherTabs = ['PRIVATE', 'TEAM', 'LOG'].filter(t => t !== panel.tab);
    const newPanel = { id: _nextId++, tab: otherTabs[0] };
    setPanels(prev => [...prev, newPanel]);
    setPanelFlexes(prev => [...prev, 1]);
    setActivePanelId(newPanel.id);
    setCurrentTab(newPanel.tab);
  };

  const handleFloatPanel = (panelId) => {
    if (panels.length <= 1) return;
    const idx = panels.findIndex(p => p.id === panelId);
    const panel = panels.find(p => p.id === panelId);
    const offset = floatingPanels.length * 30;
    setPanels(prev => {
      const newPanels = prev.filter(p => p.id !== panelId);
      if (activePanelId === panelId) {
        setActivePanelId(newPanels[0].id);
        setCurrentTab(newPanels[0].tab);
      }
      return newPanels;
    });
    setPanelFlexes(prev => prev.filter((_, i) => i !== idx));
    setFloatingPanels(prev => [
      ...prev,
      { ...panel, x: 220 + offset, y: 60 + offset, w: 1090, h: 720 },
    ]);
  };

  const handleClosePanel = (panelId) => {
    if (panels.length <= 1) return;
    const idx = panels.findIndex(p => p.id === panelId);
    setPanels(prev => {
      const newPanels = prev.filter(p => p.id !== panelId);
      if (activePanelId === panelId) {
        setActivePanelId(newPanels[0].id);
        setCurrentTab(newPanels[0].tab);
      }
      return newPanels;
    });
    setPanelFlexes(prev => prev.filter((_, i) => i !== idx));
  };

  const handleNewFloatPanel = (tab) => {
    const offset = floatingPanels.length * 30;
    setFloatingPanels(prev => [
      ...prev,
      { id: _nextId++, tab, x: 300 + offset, y: 80 + offset, w: 1090, h: 720 },
    ]);
  };

  const handleCloseFloating = (panelId) => {
    setFloatingPanels(prev => prev.filter(p => p.id !== panelId));
  };

  const handleFloatingTabChange = (panelId, newTab) => {
    setFloatingPanels(prev => prev.map(p => p.id === panelId ? { ...p, tab: newTab } : p));
  };

  // Panel resize
  const startPanelResize = useCallback((dividerIdx) => (e) => {
    e.preventDefault();
    const containerW = containerRef.current?.offsetWidth || 800;
    const startX = e.clientX;
    const startFlexes = [...panelFlexesRef.current];
    const totalFlex = startFlexes.reduce((a, b) => a + b, 0);

    const onMove = (ev) => {
      const dx = ev.clientX - startX;
      const dFlex = (dx / containerW) * totalFlex;
      setPanelFlexes(() => {
        const next = [...startFlexes];
        next[dividerIdx] = Math.max(0.15, startFlexes[dividerIdx] + dFlex);
        next[dividerIdx + 1] = Math.max(0.15, startFlexes[dividerIdx + 1] - dFlex);
        return next;
      });
    };
    const onUp = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  }, []);

  // 입력창 안내 글: 6초마다 다른 예시 (비어 있을 때만 보인다)
  const inputRef = useRef(null);
  const [hintIdx, setHintIdx] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setHintIdx(i => i + 1), 6000);
    return () => clearInterval(t);
  }, []);
  // 여러 줄(SQL·코드 붙여넣기)이면 입력창이 7줄까지 커진다. 줄바꿈은 Shift+Enter
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    if (el.value) el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [input]);
  // 카드·이어서 버튼: 입력창에 채우기만 한다. 보내는 것은 사용자가
  const pickExample = (text) => { setInput(text); inputRef.current?.focus(); };

  const clarifyCard = clarifyData ? (
        <div style={{
          margin: '4px 0', maxWidth: '640px', alignSelf: 'flex-start', width: '100%',
          padding: '16px 20px',
          backgroundColor: '#f7f7f7',
          border: '1px solid #e0e0e0',
          borderRadius: '12px',
          flexShrink: 0,
        }}>
          <div style={{ fontWeight: 'bold', color: '#111', marginBottom: '12px', fontSize: '14px' }}>
            {clarifyData.question}
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '12px' }}>
            {clarifyData.options.map(opt => (
              <label key={opt} style={{
                display: 'flex', alignItems: 'center', gap: '6px',
                padding: '6px 14px',
                backgroundColor: selectedOptions.includes(opt) ? '#111' : '#fff',
                color: selectedOptions.includes(opt) ? '#fff' : '#333',
                border: '1px solid #d0d0d0', borderRadius: '20px',
                cursor: 'pointer', fontSize: '13px', transition: 'all 0.15s', userSelect: 'none',
              }}>
                <input
                  type={clarifyData.multi_select ? 'checkbox' : 'radio'}
                  name="clarify-opt" value={opt}
                  checked={selectedOptions.includes(opt)}
                  onChange={() => {
                    if (clarifyData.multi_select) {
                      setSelectedOptions(prev => prev.includes(opt) ? prev.filter(o => o !== opt) : [...prev, opt]);
                    } else {
                      setSelectedOptions([opt]);
                    }
                  }}
                  style={{ display: 'none' }}
                />
                {opt}
              </label>
            ))}
          </div>
          <input
            type="text" className="clarify-other-input" placeholder="기타 직접 입력..."
            value={clarifyOther} onChange={e => setClarifyOther(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && (selectedOptions.length > 0 || clarifyOther.trim())) {
                bumpAgentKey(); onClarifySubmit(selectedOptions, clarifyOther);
                setSelectedOptions([]); setClarifyOther('');
              }
            }}
            style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid #ddd', outline: 'none', fontSize: '13px', marginBottom: '12px', boxSizing: 'border-box' }}
          />
          <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
            <button onClick={onClarifyCancel}
              style={{ padding: '6px 16px', border: '1px solid #ccc', borderRadius: '6px', background: '#fff', color: '#333', cursor: 'pointer', fontSize: '13px' }}>
              그냥 보내기
            </button>
            <button
              onClick={() => {
                if (selectedOptions.length === 0 && !clarifyOther.trim()) return;
                bumpAgentKey(); onClarifySubmit(selectedOptions, clarifyOther);
              }}
              style={{
                padding: '6px 16px', background: '#111', color: '#fff',
                border: 'none', borderRadius: '6px', cursor: 'pointer',
                fontSize: '13px', fontWeight: 'bold',
                opacity: (selectedOptions.length === 0 && !clarifyOther.trim()) ? 0.4 : 1,
              }}
            >확인</button>
          </div>
        </div>
  ) : null;

  return (
    <div className="content-cell" style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', padding: 0, backgroundColor: '#fff', position: 'relative' }}>

      {/* Panel area */}
      <div ref={containerRef} style={{ flex: 1, display: 'flex', overflow: 'hidden', minHeight: 0 }}>
        {panels.map((panel, idx) => (
          <Fragment key={panel.id}>
            {idx > 0 && <InternalDivider onMouseDown={startPanelResize(idx - 1)} />}
            <PanelSlot
              panel={panel}
              isActive={panel.id === activePanelId}
              isOnly={panels.length === 1}
              agentKey={agentKey}
              flexValue={panelFlexes[idx] ?? 1}
              onFocus={handlePanelFocus}
              onTabChange={handlePanelTabChange}
              onSplit={handleSplitPanel}
              onFloat={handleFloatPanel}
              onClose={handleClosePanel}
              onFloatTab={handleNewFloatPanel}
              privateMessages={privateMessages}
              messages={messages}
              agentLogs={agentLogs}
              agentList={agentList}
              handleShareToTeam={handleShareToTeam}
              handleFeedback={handleFeedback}
              isStreaming={isStreaming}
              currentTrace={currentTrace}
              logEndRef={logEndRef}
              panelCanvases={panelCanvases}
              onToggleCanvas={onToggleCanvas}
              isGraphOpen={isGraphOpen}
              onToggleGraph={onToggleGraph}
              teamChannelMode={teamChannelMode}
              onPick={pickExample}
              clarifyCard={panel.id === activePanelId && panel.tab === currentTab ? clarifyCard : null}
            />
          </Fragment>
        ))}
      </div>

      {/* Input overlay — absolutely floats over the chat area */}
      <div style={{ position: 'absolute', bottom: 0, left: 0, right: 0, zIndex: 10 }}>

      {/* Input bar */}
      <div style={{ padding: '0 0 20px' }}>
      {/* 팀 채팅 채널 안내 배너 */}
      {currentTab === 'TEAM' && teamChannelMode === 'CHAT' && (
        <div style={{
          margin: '0 40px 8px',
          padding: '7px 16px',
          borderRadius: '10px',
          background: 'linear-gradient(90deg, #dbeafe, #eff6ff)',
          border: '1px solid #93c5fd',
          display: 'flex', alignItems: 'center', gap: '8px',
        }}>
          <span style={{ fontSize: '13px' }}>💬</span>
          <span style={{ fontSize: '12px', color: '#1d4ed8', fontWeight: '600' }}>팀 채팅 전용 채널</span>
          <span style={{ fontSize: '11px', color: '#2563eb', opacity: 0.7 }}>— AI 없이 팀원끼리 대화합니다</span>
        </div>
      )}

      <div className="input-bar" style={{
        display: 'flex',
        ...(() => {
          if (currentTab === 'TEAM' && teamChannelMode === 'CHAT')
            return { backgroundColor: 'rgba(59,130,246,0.08)', boxShadow: 'inset 0 0 0 1.5px rgba(59,130,246,0.45)' };
          const routeColors = {
            general_agent:    { backgroundColor: 'rgba(34,197,94,0.08)',  boxShadow: 'inset 0 0 0 1.5px rgba(34,197,94,0.55)' },
            expert_agent:     { backgroundColor: 'rgba(99,102,241,0.08)', boxShadow: 'inset 0 0 0 1.5px rgba(99,102,241,0.55)' },
            coding_math_agent:{ backgroundColor: 'rgba(249,115,22,0.08)', boxShadow: 'inset 0 0 0 1.5px rgba(249,115,22,0.55)' },
            helper_agent:     { backgroundColor: 'rgba(20,184,166,0.08)', boxShadow: 'inset 0 0 0 1.5px rgba(20,184,166,0.55)' },
            records_agent:    { backgroundColor: 'rgba(20,184,166,0.08)', boxShadow: 'inset 0 0 0 1.5px rgba(20,184,166,0.55)' },
          };
          return routeColors[currentRoute] || { backgroundColor: 'rgba(0,0,0,0.07)', boxShadow: 'inset 0 0 0 1.5px rgba(0,0,0,0.35), inset 0 0 40px rgba(0,0,0,0.21)' };
        })(),
        backdropFilter: 'blur(2px)', WebkitBackdropFilter: 'blur(2px)',
        borderRadius: '40px',
        padding: '12px 20px', gap: '15px', alignItems: 'center',
        margin: '0 40px', flexShrink: 0,
        transition: 'background-color 0.2s, box-shadow 0.2s',
      }}>
        {!(currentTab === 'TEAM' && teamChannelMode === 'CHAT') && (
          <AgentDropdown selectedAgentId={selectedAgentId} setSelectedAgentId={setSelectedAgentId} agentList={agentList} />
        )}
        <textarea
          ref={inputRef} rows={1} className="chat-input" aria-label="메시지"
          style={{ flex: 1, minWidth: 0, border: 'none', background: 'transparent', outline: 'none', fontSize: '16px', fontFamily: 'inherit', lineHeight: 1.45, resize: 'none', padding: 0, maxHeight: '160px' }}
          placeholder={
            clarifyData ? '위에서 고르거나, 그냥 새로 물어보세요' :
            isStreaming ? '응답을 기다리는 중...' :
            (currentTab === 'TEAM' && teamChannelMode === 'CHAT') ? '팀원에게 메시지 보내기...' :
            currentTab === 'TEAM' && hintIdx % 2 === 0 ? '질문하면 AI가 답해요 · 팀원에게 남기는 말은 그대로 보내세요' :
            placeholderAt(hintIdx, currentTab === 'PRIVATE')
          }
          value={input} disabled={isStreaming}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); bumpAgentKey(); handleSendMessage(); } }}
        />
        <button
          className="btn-send"
          onClick={() => { bumpAgentKey(); handleSendMessage(); }}
          disabled={isStreaming}
          style={{
            background: isStreaming ? '#aaa' : '#000',
            color: '#fff', border: 'none', borderRadius: '50%',
            width: '36px', height: '36px',
            cursor: isStreaming ? 'not-allowed' : 'pointer',
            fontWeight: 'bold', flexShrink: 0, fontSize: '16px',
          }}
        >→</button>
      </div>
      </div>{/* /input bar wrapper */}

      </div>{/* /Input overlay */}

      {/* Floating panels */}
      {floatingPanels.map(fp => (
        <FloatingPanel
          key={fp.id} panel={fp}
          privateMessages={privateMessages} messages={messages}
          agentLogs={agentLogs} agentList={agentList}
          handleShareToTeam={handleShareToTeam} handleFeedback={handleFeedback}
          isStreaming={isStreaming} currentTrace={currentTrace}
          onClose={() => handleCloseFloating(fp.id)}
          onChangeTab={handleFloatingTabChange}
        />
      ))}
    </div>
  );
}
