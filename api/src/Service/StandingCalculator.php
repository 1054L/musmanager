<?php

namespace App\Service;

use App\Entity\Tournament;
use App\Entity\TournamentTeam;
use App\Entity\MusMatch;

class StandingCalculator
{
    public function calculate(Tournament $tournament): array
    {
        $tournamentTeams = $tournament->getTournamentTeams()->toArray();
        return $this->calculateForTeams($tournamentTeams);
    }

    public function calculateByGroups(Tournament $tournament): array
    {
        $groups = [];
        foreach ($tournament->getTournamentTeams() as $tt) {
            $groupName = $tt->getMesa() ?: 'Grupo A';
            $groups[$groupName][] = $tt;
        }

        ksort($groups, SORT_NATURAL);

        $groupedStandings = [];
        foreach ($groups as $groupName => $teams) {
            $groupedStandings[$groupName] = $this->calculateForTeams($teams, true);
        }

        return $groupedStandings;
    }

    /**
     * @param TournamentTeam[] $tournamentTeams
     */
    private function calculateForTeams(array $tournamentTeams, bool $onlyGroupStage = false): array
    {
        $standings = [];

        foreach ($tournamentTeams as $tt) {
            $stats = [
                'id' => $tt->getId(),
                'teamName' => $tt->getTeam()->getName(),
                'groupName' => $tt->getMesa(),
                'matchesPlayed' => 0,
                'matchesWon' => 0,
                'matchesLost' => 0,
                'vacasWon' => 0,
                'vacasLost' => 0,
                'vacasDiff' => 0,
                'tantosFavor' => 0,
                'tantosContra' => 0,
                'tantosDiff' => 0
            ];

            // Calculate from all matches (both as team1 and team2)
            $allMatches = array_merge(
                $tt->getMatchesAsTeam1()->toArray(),
                $tt->getMatchesAsTeam2()->toArray()
            );

            foreach ($allMatches as $match) {
                if ($onlyGroupStage && $match->getBracketRound() !== null) {
                    continue;
                }

                // Only count finished matches that have a winner
                if ($match->getWinner() === null) {
                    continue;
                }

                $isTeam1 = $match->getTeam1() === $tt;
                $stats['matchesPlayed']++;

                if ($match->getWinner() === $tt) {
                    $stats['matchesWon']++;
                } else {
                    $stats['matchesLost']++;
                }

                if ($isTeam1) {
                    $stats['vacasWon'] += $match->getScoreTeam1();
                    $stats['vacasLost'] += $match->getScoreTeam2();
                } else {
                    $stats['vacasWon'] += $match->getScoreTeam2();
                    $stats['vacasLost'] += $match->getScoreTeam1();
                }

                // Sum points favor and contra from MusMatchGame
                foreach ($match->getGames() as $game) {
                    if ($isTeam1) {
                        $stats['tantosFavor'] += $game->getPointsTeam1();
                        $stats['tantosContra'] += $game->getPointsTeam2();
                    } else {
                        $stats['tantosFavor'] += $game->getPointsTeam2();
                        $stats['tantosContra'] += $game->getPointsTeam1();
                    }
                }
            }

            $stats['vacasDiff'] = $stats['vacasWon'] - $stats['vacasLost'];
            $stats['tantosDiff'] = $stats['tantosFavor'] - $stats['tantosContra'];
            $standings[] = $stats;
        }

        // Sort according to EXACT Mus criteria:
        // 1. matchesWon (1 point per win)
        // 2. vacasDiff (best vaca difference)
        // 3. vacasWon (most vacas won)
        // 4. tantosFavor (most tantos scored)
        // 5. tantosDiff (best tanto difference)
        // 6. tantosContra (fewest tantos conceded - ascending)
        usort($standings, fn($a, $b) => $this->compareByMusCriteria($a, $b));

        return $standings;
    }

    /**
     * Computes complete 1..N final standings across the entire tournament,
     * supporting league, eliminatory, and groups+eliminatory formats.
     */
    public function calculateFinalStandings(Tournament $tournament): array
    {
        $type = $tournament->getType();
        $tournamentTeams = $tournament->getTournamentTeams()->toArray();

        if (empty($tournamentTeams)) {
            return [
                'type' => $type,
                'status' => $tournament->getStatus(),
                'isProvisional' => $tournament->getStatus() !== 'finished',
                'hasKnockout' => false,
                'hasThirdPlace' => $tournament->isHasThirdPlace(),
                'standings' => [],
            ];
        }

        if ($type === 'league') {
            $rows = $this->calculate($tournament);
            $isProvisional = $tournament->getStatus() !== 'finished';
            $standings = [];
            foreach ($rows as $idx => $row) {
                $row['position'] = $idx + 1;
                $row['phaseKey'] = 'league';
                $row['phaseRound'] = null;
                $row['groupRank'] = null;
                $row['isAlive'] = $isProvisional;
                $standings[] = $row;
            }

            return [
                'type' => $type,
                'status' => $tournament->getStatus(),
                'isProvisional' => $isProvisional,
                'hasKnockout' => false,
                'hasThirdPlace' => false,
                'standings' => $standings,
            ];
        }

        // For 'groups' and 'eliminatory', build group map if applicable
        $groupInfoByTeamId = [];
        $teamsPerGroup = 2;
        if ($type === 'groups') {
            $cfg = $tournament->getLeagueMatchDays();
            if (is_array($cfg) && isset($cfg['teamsPerGroup'])) {
                $teamsPerGroup = max(1, (int)$cfg['teamsPerGroup']);
            }
            $groupedStandings = $this->calculateByGroups($tournament);
            foreach ($groupedStandings as $groupName => $groupRows) {
                foreach ($groupRows as $idx => $gRow) {
                    $groupInfoByTeamId[$gRow['id']] = [
                        'groupName' => $groupName,
                        'groupRank' => $idx + 1,
                    ];
                }
            }
        }

        // Inspect all knockout matches
        $knockoutMatches = [];
        foreach ($tournament->getMatches() as $m) {
            if ($m->getBracketRound() !== null) {
                $knockoutMatches[] = $m;
            }
        }
        $hasKnockout = count($knockoutMatches) > 0;

        $entries = [];
        foreach ($tournamentTeams as $tt) {
            $ttId = $tt->getId();
            $stats = $this->computeOverallRealMatchStats($tt);
            $groupMeta = $groupInfoByTeamId[$ttId] ?? ['groupName' => $tt->getMesa(), 'groupRank' => null];
            $stats['groupName'] = $groupMeta['groupName'];
            $stats['groupRank'] = $groupMeta['groupRank'];

            $koStatus = $this->resolveKnockoutPlacement($tt, $knockoutMatches);

            if ($koStatus !== null) {
                $stats['koTier'] = $koStatus['tier'];
                $stats['phaseKey'] = $koStatus['phaseKey'];
                $stats['phaseRound'] = $koStatus['phaseRound'];
                $stats['isAlive'] = $koStatus['isAlive'];
            } elseif ($type === 'groups' && $groupMeta['groupRank'] !== null) {
                $stats['koTier'] = 1000 + (int)$groupMeta['groupRank'];
                $stats['phaseKey'] = 'group_stage';
                $stats['phaseRound'] = null;
                $stats['isAlive'] = !$hasKnockout && ((int)$groupMeta['groupRank'] <= $teamsPerGroup);
            } else {
                $stats['koTier'] = 9999;
                $stats['phaseKey'] = 'pending';
                $stats['phaseRound'] = null;
                $stats['isAlive'] = false;
            }

            $entries[] = $stats;
        }

        usort($entries, function ($a, $b) {
            if ($a['koTier'] !== $b['koTier']) {
                return $a['koTier'] <=> $b['koTier'];
            }
            $musCmp = $this->compareByMusCriteria($a, $b);
            if ($musCmp !== 0) {
                return $musCmp;
            }
            $gCmp = strnatcasecmp((string)($a['groupName'] ?? ''), (string)($b['groupName'] ?? ''));
            if ($gCmp !== 0) {
                return $gCmp;
            }
            return strnatcasecmp((string)$a['teamName'], (string)$b['teamName']);
        });

        $standings = [];
        foreach ($entries as $idx => $entry) {
            unset($entry['koTier']);
            $entry['position'] = $idx + 1;
            $standings[] = $entry;
        }

        // Determine if any knockout matches are still pending or if tournament is not finished
        $allKoFinished = $hasKnockout;
        foreach ($knockoutMatches as $km) {
            if ($km->getWinner() === null && ($km->getTeam1() !== null || $km->getTeam2() !== null)) {
                $allKoFinished = false;
                break;
            }
        }
        $isProvisional = $tournament->getStatus() !== 'finished' && !($hasKnockout && $allKoFinished);

        return [
            'type' => $type,
            'status' => $tournament->getStatus(),
            'isProvisional' => $isProvisional,
            'hasKnockout' => $hasKnockout,
            'hasThirdPlace' => $tournament->isHasThirdPlace(),
            'standings' => $standings,
        ];
    }

    private function computeOverallRealMatchStats(TournamentTeam $tt): array
    {
        $stats = [
            'id' => $tt->getId(),
            'teamName' => $tt->getTeam()->getName(),
            'groupName' => $tt->getMesa(),
            'matchesPlayed' => 0,
            'matchesWon' => 0,
            'matchesLost' => 0,
            'vacasWon' => 0,
            'vacasLost' => 0,
            'vacasDiff' => 0,
            'tantosFavor' => 0,
            'tantosContra' => 0,
            'tantosDiff' => 0,
        ];

        $allMatches = array_merge(
            $tt->getMatchesAsTeam1()->toArray(),
            $tt->getMatchesAsTeam2()->toArray()
        );

        foreach ($allMatches as $match) {
            // Skip BYEs and unfinished matches
            if ($match->getTeam1() === null || $match->getTeam2() === null) {
                continue;
            }
            if ($match->getWinner() === null) {
                continue;
            }

            $isTeam1 = $match->getTeam1() === $tt;
            $stats['matchesPlayed']++;

            if ($match->getWinner() === $tt) {
                $stats['matchesWon']++;
            } else {
                $stats['matchesLost']++;
            }

            if ($isTeam1) {
                $stats['vacasWon'] += $match->getScoreTeam1();
                $stats['vacasLost'] += $match->getScoreTeam2();
            } else {
                $stats['vacasWon'] += $match->getScoreTeam2();
                $stats['vacasLost'] += $match->getScoreTeam1();
            }

            foreach ($match->getGames() as $game) {
                if ($isTeam1) {
                    $stats['tantosFavor'] += $game->getPointsTeam1();
                    $stats['tantosContra'] += $game->getPointsTeam2();
                } else {
                    $stats['tantosFavor'] += $game->getPointsTeam2();
                    $stats['tantosContra'] += $game->getPointsTeam1();
                }
            }
        }

        $stats['vacasDiff'] = $stats['vacasWon'] - $stats['vacasLost'];
        $stats['tantosDiff'] = $stats['tantosFavor'] - $stats['tantosContra'];

        return $stats;
    }

    /**
     * @param MusMatch[] $knockoutMatches
     */
    private function resolveKnockoutPlacement(TournamentTeam $tt, array $knockoutMatches): ?array
    {
        $teamMatches = [];
        foreach ($knockoutMatches as $km) {
            if ($km->getTeam1() === $tt || $km->getTeam2() === $tt) {
                $teamMatches[] = $km;
            }
        }

        if (empty($teamMatches)) {
            return null;
        }

        $minActiveRound = null;
        $eliminatedRound = null;

        foreach ($teamMatches as $km) {
            $round = (int)$km->getBracketRound();
            $pos = (int)($km->getBracketPosition() ?? 0);
            $winner = $km->getWinner();

            // Grand Final
            if ($round === 1 && $pos === 0) {
                if ($winner !== null) {
                    if ($winner === $tt) {
                        return ['tier' => 10, 'phaseKey' => 'champion', 'phaseRound' => 1, 'isAlive' => false];
                    }
                    return ['tier' => 20, 'phaseKey' => 'runner_up', 'phaseRound' => 1, 'isAlive' => false];
                }
                return ['tier' => 15, 'phaseKey' => 'finalist', 'phaseRound' => 1, 'isAlive' => true];
            }

            // 3rd & 4th Place match
            if ($round === 1 && $pos === 1) {
                if ($winner !== null) {
                    if ($winner === $tt) {
                        return ['tier' => 30, 'phaseKey' => 'third_place', 'phaseRound' => 1, 'isAlive' => false];
                    }
                    return ['tier' => 40, 'phaseKey' => 'fourth_place', 'phaseRound' => 1, 'isAlive' => false];
                }
                // Waiting for 3rd/4th place match (already lost semifinal, rank below active semifinalists)
                return ['tier' => 125, 'phaseKey' => 'third_place_contender', 'phaseRound' => 2, 'isAlive' => true];
            }

            if ($round >= 2) {
                if ($winner === null) {
                    if ($minActiveRound === null || $round < $minActiveRound) {
                        $minActiveRound = $round;
                    }
                } elseif ($winner !== $tt) {
                    if ($eliminatedRound === null || $round < $eliminatedRound) {
                        $eliminatedRound = $round;
                    }
                }
            }
        }

        if ($minActiveRound !== null && ($eliminatedRound === null || $minActiveRound < $eliminatedRound)) {
            return [
                'tier' => 100 + $minActiveRound * 10,
                'phaseKey' => $this->roundToPhaseKey($minActiveRound),
                'phaseRound' => $minActiveRound,
                'isAlive' => true,
            ];
        }

        if ($eliminatedRound !== null) {
            return [
                'tier' => 100 + $eliminatedRound * 10 + 5,
                'phaseKey' => $this->roundToPhaseKey($eliminatedRound),
                'phaseRound' => $eliminatedRound,
                'isAlive' => false,
            ];
        }

        // Edge case: won a match (or BYE) in a round, next match in bracket not populated yet
        $bestWonRound = null;
        foreach ($teamMatches as $km) {
            if ($km->getWinner() === $tt) {
                $r = (int)$km->getBracketRound();
                if ($bestWonRound === null || $r < $bestWonRound) {
                    $bestWonRound = $r;
                }
            }
        }
        $reachedRound = max(1, ($bestWonRound ?? 2) - 1);
        return [
            'tier' => 100 + $reachedRound * 10,
            'phaseKey' => $this->roundToPhaseKey($reachedRound),
            'phaseRound' => $reachedRound,
            'isAlive' => true,
        ];
    }

    private function roundToPhaseKey(int $round): string
    {
        return match ($round) {
            1 => 'final',
            2 => 'semifinals',
            3 => 'quarterfinals',
            4 => 'round_16',
            5 => 'round_32',
            6 => 'round_64',
            default => 'round_n',
        };
    }

    private function compareByMusCriteria(array $a, array $b): int
    {
        if ($b['matchesWon'] !== $a['matchesWon']) return $b['matchesWon'] <=> $a['matchesWon'];
        if ($b['vacasDiff'] !== $a['vacasDiff']) return $b['vacasDiff'] <=> $a['vacasDiff'];
        if ($b['vacasWon'] !== $a['vacasWon']) return $b['vacasWon'] <=> $a['vacasWon'];
        if ($b['tantosFavor'] !== $a['tantosFavor']) return $b['tantosFavor'] <=> $a['tantosFavor'];
        if ($b['tantosDiff'] !== $a['tantosDiff']) return $b['tantosDiff'] <=> $a['tantosDiff'];
        return $a['tantosContra'] <=> $b['tantosContra']; // ASCENDING
    }
}
