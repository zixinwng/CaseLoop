# Spec Delta

## Purpose

Defines the public CaseLoop landing experience so visitors can understand the governance workflow, inspect clearly labeled examples, and enter the correct demo or self-hosted flow through a consistent SearchLab presentation.

## ADDED Requirements

### Requirement: QueryJudge-aligned landing narrative
The landing page SHALL present the CaseLoop value proposition through the reusable QueryJudge V3 layout and an ordered narrative from visitor pain through governance, evidence, trust, deployment, and entry action.

#### Scenario: Visitor reads the complete page
- **WHEN** a visitor opens the public landing page
- **THEN** the page presents a two-column hero, product facts, problem/solution pairs, a three-step governance flow, an attribution result example, trust safeguards, human/AI responsibilities, a comparison, deployment information, FAQs, and a final call to action

#### Scenario: Visitor uses section navigation
- **WHEN** a visitor activates a landing navigation link
- **THEN** the corresponding section exists and is positioned below the sticky navigation without hiding its heading

### Requirement: CaseLoop-specific public copy
Landing copy SHALL use canonical CaseLoop terminology and accurate product capabilities, with a hero subtitle focused on multiple sources and one-click AI attribution reports.

#### Scenario: Visitor reads the hero
- **WHEN** a visitor reads the hero subtitle
- **THEN** it explains multi-source intake, automatic deduplication and clustering, one-click AI attribution reports, human confirmation, and verification tracking without naming QueryJudge or RulePilot

#### Scenario: Visitor reads sample results
- **WHEN** sample metrics, clusters, queries, or recommendations are displayed
- **THEN** they are explicitly labeled as sample data and are not presented as customer outcomes

### Requirement: Time-free demo reset messaging
Demo reset messaging SHALL state only that demo data resets daily and MUST NOT expose a concrete reset time or timezone on the landing page.

#### Scenario: Visitor enters through a demo call to action
- **WHEN** demo guidance or reset information is visible
- **THEN** it says that demo data resets daily without a clock time or timezone

### Requirement: Instance-aware entry actions
The landing page SHALL preserve instance-aware demo, console, setup, and login routing and SHALL provide administrator and member demo entry where applicable.

#### Scenario: Demo visitor starts the walkthrough
- **WHEN** a visitor on a demo instance activates the primary call to action
- **THEN** the visitor enters the administrator demo workflow, while a separate action provides the member workflow

#### Scenario: Self-hosted visitor continues
- **WHEN** a self-hosted visitor activates the primary call to action
- **THEN** the action follows the existing console, setup, or login state without changing route behavior

### Requirement: Accessible landing interactions
Interactive sample controls, code copying, FAQs, links, and buttons SHALL expose their state and remain usable by keyboard and on mobile layouts.

#### Scenario: Visitor explores the governance flow
- **WHEN** a visitor activates one of the three flow tabs
- **THEN** the matching panel is exposed with tab semantics and the other panels remain hidden

#### Scenario: Visitor copies the quick-start command
- **WHEN** a visitor activates the copy action
- **THEN** the page reports copied or failed status and exposes that status to assistive technology

#### Scenario: Visitor uses reduced motion or a small screen
- **WHEN** reduced motion is requested or the viewport crosses the supported landing breakpoints
- **THEN** nonessential motion is disabled and content reflows without page-level horizontal overflow

### Requirement: Shared visual and locale contracts
The landing page SHALL reuse CaseLoop design tokens and shared primitives where applicable, keep visible Chinese copy in the locale bundle, and preserve light/dark contrast and canonical terminology guards.

#### Scenario: Landing implementation is validated
- **WHEN** Web tests, Landing-scoped Vue type checking, the production build, and supported browser checks run
- **THEN** landing locale keys resolve, banned terminology remains absent, prohibited visual treatments are not introduced, and all Landing-related checks pass; unrelated pre-existing whole-repository type errors are recorded separately
