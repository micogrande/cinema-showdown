import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Trophy } from 'lucide-react';
import { CinemaHeader } from './components/common/CinemaHeader';
import { ToastStack } from './components/common/ToastStack';
import { HomeScreen } from './components/home/HomeScreen';
import { LeaderboardPanel } from './components/leaderboard/LeaderboardPanel';
import { LobbyScreen } from './components/lobby/LobbyScreen';
import { WinnerPodiumScreen } from './components/podium/WinnerPodiumScreen';
import { RoundRevealScreen } from './components/reveal/RoundRevealScreen';
import { ActorSpotlight } from './components/round/ActorSpotlight';
import { ChallengeBanner } from './components/round/ChallengeBanner';
import { CountdownTimer } from './components/round/CountdownTimer';
import { MovieSearchInput } from './components/search/MovieSearchInput';
import { PickedMoviesShelf } from './components/turn/PickedMoviesShelf';
import { TurnOrderBar } from './components/turn/TurnOrderBar';
import { GameProvider, useGame } from './state/gameStore';
import { CARD_SURFACE, cn } from './styles/ui';

function CinemaShowdownStage(): JSX.Element {
  const {
    room,
    playerId,
    isHost,
    isMyTurn,
    hasSubmittedThisRound,
    serverOffsetMs,
    nextRound,
    playAgain,
    leaveLobby,
    pushToast,
  } = useGame();

  const [isAdvancing, setIsAdvancing] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  const [mobileStandingsOpen, setMobileStandingsOpen] = useState(false);

  const activePhase = room?.phase ?? 'home';
  const activeRoundNumber = room?.currentRound?.roundNumber ?? 0;

  useEffect(() => {
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
    setMobileStandingsOpen(false);
  }, [activePhase, activeRoundNumber]);

  const hostName = useMemo(() => {
    if (!room) {
      return 'Host';
    }
    return (
      room.players.find((player) => player.id === room.hostPlayerId)?.name ??
      'Host'
    );
  }, [room]);

  const pickedMovieIds = useMemo(() => {
    const ids = new Set<string>();
    if (room?.currentRound) {
      for (const movie of room.currentRound.pickedMovies) {
        ids.add(movie.id);
      }
    }
    return ids;
  }, [room?.currentRound]);

  const myLeaderboardEntry = useMemo(() => {
    if (!room || !playerId) {
      return null;
    }
    return (
      room.leaderboard.find((entry) => entry.playerId === playerId) ?? null
    );
  }, [room, playerId]);

  const handleNextRound = useCallback(async () => {
    if (isAdvancing) {
      return;
    }
    setIsAdvancing(true);
    try {
      const ack = await nextRound();
      if (!ack.ok) {
        pushToast('error', ack.error);
      }
    } finally {
      setIsAdvancing(false);
    }
  }, [isAdvancing, nextRound, pushToast]);

  const handlePlayAgain = useCallback(async () => {
    if (isResetting) {
      return;
    }
    setIsResetting(true);
    try {
      const ack = await playAgain();
      if (!ack.ok) {
        pushToast('error', ack.error);
      }
    } finally {
      setIsResetting(false);
    }
  }, [isResetting, playAgain, pushToast]);

  const renderContent = (): JSX.Element => {
    if (!room) {
      return <HomeScreen />;
    }

    if (room.phase === 'lobby') {
      return <LobbyScreen />;
    }

    if (room.phase === 'round_active' && room.currentRound) {
      const round = room.currentRound;
      const activePlayerName =
        round.activePlayerId !== null
          ? (room.players.find((player) => player.id === round.activePlayerId)
              ?.name ?? 'Next player')
          : null;

      const timerLabel =
        round.gameMode === 'simultaneous'
          ? hasSubmittedThisRound
            ? 'Locked in — waiting for others'
            : 'Submit before time expires'
          : isMyTurn
            ? 'Your turn — lock in a pick'
            : `Waiting for ${activePlayerName ?? 'player'}...`;

      const searchDisabled = !isMyTurn || hasSubmittedThisRound;
      const searchDisabledReason = hasSubmittedThisRound
        ? 'Your pick is locked in for this round.'
        : round.gameMode === 'turn_based'
          ? `Waiting for ${activePlayerName ?? 'the active player'} to pick a movie...`
          : 'Waiting for round to resume...';

      return (
        <main
          id="active-round-stage"
          className="mx-auto w-full max-w-6xl space-y-5 px-4 pb-12 pt-5 sm:px-6"
        >
          {/* Stage Top Row: Challenge Banner + Drift-Free Countdown Timer */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:items-stretch">
            <div className="lg:col-span-8">
              <ChallengeBanner
                challenge={round.challenge}
                roundNumber={round.roundNumber}
                totalRounds={round.totalRounds}
                gameMode={round.gameMode}
              />
            </div>
            <div className="lg:col-span-4">
              <CountdownTimer
                timerEndsAt={round.timerEndsAt}
                timerDurationSec={round.timerDurationSec}
                serverOffsetMs={serverOffsetMs}
                label={timerLabel}
                isMyTurn={isMyTurn}
                challenge={round.challenge}
              />
            </div>
          </div>

          {/* Turn Queue / Simultaneous Lock-In Progress */}
          <TurnOrderBar
            round={round}
            players={room.players}
            myPlayerId={playerId}
          />

          {/* Main Theater Stage: Actor Spotlight + Search/Picked Shelf + Live Standings */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start">
            <section
              aria-label="Featured actor"
              className="lg:col-span-4"
            >
              <ActorSpotlight
                actor={round.actor}
                challenge={round.challenge}
              />
            </section>

            <section
              aria-label="Movie selection and round picks"
              className="space-y-5 lg:col-span-5"
            >
              <MovieSearchInput
                actorName={round.actor.name}
                challenge={round.challenge}
                gameMode={round.gameMode}
                disabled={searchDisabled}
                disabledReason={searchDisabledReason}
                pickedMovieIds={pickedMovieIds}
                mySubmittedMovie={round.mySubmittedMovie}
              />

              <PickedMoviesShelf round={round} />
            </section>

            {/* Desktop Sticky Live Standings Sidebar */}
            <aside
              aria-label="Live standings"
              className="hidden lg:sticky lg:top-20 lg:col-span-3 lg:block"
            >
              <LeaderboardPanel
                entries={room.leaderboard}
                myPlayerId={playerId}
                roundNumber={round.roundNumber}
                totalRounds={round.totalRounds}
              />
            </aside>

            {/* Mobile Collapsible Live Standings Drawer */}
            <div className="lg:hidden">
              <button
                id="btn-toggle-mobile-standings"
                type="button"
                onClick={() => setMobileStandingsOpen((prev) => !prev)}
                aria-expanded={mobileStandingsOpen}
                className={cn(
                  CARD_SURFACE,
                  'flex w-full items-center justify-between px-4 py-3 text-left text-sm font-medium text-ink-primary transition-colors hover:bg-cinema-elevated',
                )}
              >
                <span className="inline-flex items-center gap-2">
                  <Trophy className="h-4 w-4 text-lb-gold" aria-hidden="true" />
                  <span>Live Standings</span>
                  {myLeaderboardEntry !== null && (
                    <span className="font-mono text-xs tabular-nums text-ink-secondary">
                      · #{myLeaderboardEntry.rank} ({myLeaderboardEntry.totalScore} pts)
                    </span>
                  )}
                </span>
                {mobileStandingsOpen ? (
                  <ChevronUp className="h-4 w-4 text-ink-secondary" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-4 w-4 text-ink-secondary" aria-hidden="true" />
                )}
              </button>

              {mobileStandingsOpen && (
                <div className="mt-3">
                  <LeaderboardPanel
                    entries={room.leaderboard}
                    myPlayerId={playerId}
                    roundNumber={round.roundNumber}
                    totalRounds={round.totalRounds}
                    compact
                  />
                </div>
              )}
            </div>
          </div>
        </main>
      );
    }

    if (room.phase === 'round_reveal' && room.lastReveal) {
      return (
        <main
          id="reveal-stage"
          className="mx-auto w-full max-w-6xl px-4 pb-12 pt-5 sm:px-6"
        >
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
            <div className="lg:col-span-8">
              <RoundRevealScreen
                reveal={room.lastReveal}
                myPlayerId={playerId}
                isHost={isHost}
                hostName={hostName}
                onNextRound={handleNextRound}
                isAdvancing={isAdvancing}
              />
            </div>
            <aside
              aria-label="Updated standings"
              className="lg:sticky lg:top-20 lg:col-span-4"
            >
              <LeaderboardPanel
                entries={room.leaderboard}
                myPlayerId={playerId}
                roundNumber={room.lastReveal.roundNumber}
                totalRounds={room.lastReveal.totalRounds}
              />
            </aside>
          </div>
        </main>
      );
    }

    if (room.phase === 'game_over') {
      return (
        <main
          id="podium-stage-wrapper"
          className="mx-auto w-full max-w-5xl px-4 pb-14 pt-6 sm:px-6"
        >
          <WinnerPodiumScreen
            room={room}
            myPlayerId={playerId}
            isHost={isHost}
            onPlayAgain={handlePlayAgain}
            onLeaveRoom={leaveLobby}
            isResetting={isResetting}
          />
        </main>
      );
    }

    return <HomeScreen />;
  };

  return (
    <div className="cinema-stage-bg flex min-h-screen flex-col text-ink-primary">
      <CinemaHeader showLeaveButton={room !== null} />
      <div className="flex-1">{renderContent()}</div>
      <ToastStack />
    </div>
  );
}

export function App(): JSX.Element {
  return (
    <GameProvider>
      <CinemaShowdownStage />
    </GameProvider>
  );
}

export default App;
