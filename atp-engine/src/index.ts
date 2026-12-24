// @algonomia/atp-engine: ATP (transfer-pricing adjustment) computation and benchmark-target optimization.
export {AtpComputation} from './controller/atp-computation.ts';
export {TaxAllocationError} from './controller/atp-fiscal-computation.ts';
export {dataParser} from './controller/parsers/data-parser.ts';
export {rulesParser} from './controller/parsers/rules-parser.ts';
export {bestRuleAffectation, bestRuleResolution, getCounterpart, rulesAffectation, type TDataWithCompatibleRules} from './controller/rules-affectation.ts';
export {computeAtp, type IAtpInput, type IAtpResult} from './compute.ts';
export {setLogger, type ILogger} from './logger.ts';
export {CurrencyChange, type IHomogenizedMoney} from './money/currency-change.ts';
export {exchangesRatesParser, type IExchangesRates} from './money/exchanges-rates.ts';
export {MoneyType, type IMoneyJson, type IMoneyOptions, type TCurrency} from './money/money-type.ts';
export {getValueFromKeyIfTypeCompatible, getValueFromKeyIfTypeCompatibleMandatory} from './parsing/parsing.ts';
export {buildOptimizationCombination, type IDataOutputCombined, type IOptimizationCombination} from './optimization/combination.ts';
export {evaluateTargets, sumTaxExpenses, SCORING_VERSION, type IScoringOptions} from './optimization/evaluate.ts';
export {
    optimizeAndCombine,
    optimizeAtp,
    type IOptimizationCombinedResult,
    type IOptimizationOptions,
    type IOptimizationResult,
    type IOptimizationSummary,
    type TOptimizationInput,
} from './optimization/optimize.ts';
export {isOptimizedRule, updateRulesWithParameters} from './optimization/targets.ts';
export type {IData, IDataOutput, IDataOutputWHT, IDataTaxPayer, TDataWithRule} from './interfaces/data.interface.ts';
export {
    EAccountingImpact,
    EKPIName,
    ENoTPARuleApplicationModulation,
    ERechargingMethod,
    ERuleApplicationModulation,
    ETPMethod,
    type IRules,
    type TRechargingMethods,
} from './interfaces/rules.interface.ts';
export {Optimizer, type IOptimizerOptions, type IOptimizerResult, type IOptimizerSettings} from './optimization/optimizer.ts';
export {problemFromRules, selectStart, startingCandidates, type IProblem, type TStartName} from './optimization/problem.ts';
