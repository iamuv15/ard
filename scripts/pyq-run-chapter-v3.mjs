import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import {
  GeminiKeyPool,
  getAllGeminiKeys,
  loadCheckpoint,
  loadEnvFile,
  renderProgressBar,
  runWithConcurrency,
  saveCheckpoint,
} from './pyq-lib.mjs'

loadEnvFile()
const require = createRequire(import.meta.url)
const pg = require('pg')

const args = process.argv.slice(2)
function getArg(flag, fallback) {
  const i = args.indexOf(flag)
  return i !== -1 && i + 1 < args.length ? args[i + 1] : fallback
}
const CHAPTER_ID = parseInt(getArg('--chapter-id', '17'), 10)
const MODEL = getArg('--model', 'gemini-3.5-flash-lite')
const BATCH_SIZE = Math.min(Math.max(parseInt(getArg('--batch-size', '25'), 10) || 25, 5), 30)
const CONCURRENCY = Math.min(Math.max(parseInt(getArg('--concurrency', '3'), 10) || 3, 1), 6)
const RESET = args.includes('--reset')

const BLUEPRINT_PATH = path.join(process.cwd(), 'checkpoints', 'pyq_blueprint_final.json')
const CHECKPOINT_PATH = path.join(process.cwd(), 'checkpoints', `pyq_tag_ch${CHAPTER_ID}_v3_checkpoint.json`)
const RESULTS_JSON_PATH = path.join(process.cwd(), 'checkpoints', `pyq_tag_ch${CHAPTER_ID}_v3_results.json`)
const REPORT_MD_PATH = path.join(process.cwd(), 'checkpoints', `pyq_tag_ch${CHAPTER_ID}_v3_report.md`)

// Canonical subtopic merger per chapter
function canonicalizeSubtopic(sub, chapterId) {
  const s = String(sub || 'General').trim()
  const l = s.toLowerCase()
  if (chapterId === 17) {
    if (/cropping\s*system|intercrop|relay|multiple\s*crop|smother|rotation|mixed\s*crop|strip\s*crop|catch\s*crop|trap\s*crop|ratoon/.test(l)) return 'Cropping Systems & Patterns'
    if (/organic|natural\s*farming|pkvy|bpkp|vermicompost|bio[\s-]*fertil/.test(l)) return 'Organic & Natural Farming'
    if (/agro[\s-]*climatic|ecological\s*zone|climatic\s*zone/.test(l)) return 'Agro-Climatic Zones'
    if (/insurance|pmfby|msp|scheme|polic|pricing|cacp/.test(l)) return 'Crop Insurance, MSP & Schemes'
    if (/tillage|seedbed|plough|implement|puddling|subsoil/.test(l)) return 'Tillage & Seedbed Preparation'
    if (/mulch|moisture\s*conservation|residue|conservation\s*ag/.test(l)) return 'Moisture Conservation & Mulching'
    if (/dryland|rainfed|drought|watershed/.test(l)) return 'Dryland & Rainfed Agriculture'
    if (/meteorolog|monsoon|weather|climate|rainfall|dew\s*point|temperature/.test(l)) return 'Agricultural Meteorology & Seasons'
    if (/season|kharif|rabi|zaid|marketing/.test(l)) return 'Cropping Seasons & Classification'
    if (/rice|paddy|sri\b/.test(l)) return 'Rice Agronomy'
    if (/wheat|barley|maize|millet|sorghum|pearl|cereal/.test(l)) return 'Cereals & Millets'
    if (/oilseed|groundnut|soybean|mustard|sunflower|sesame|pulse|legume|chickpea|pigeon/.test(l)) return 'Pulses & Oilseeds'
    if (/storage|post[\s-]*harvest|moisture\s*content/.test(l)) return 'Seed & Grain Storage'
    if (/weed|herbicid/.test(l)) return 'Weed Management'
    if (/fundamental|definition|history|institute|research|centre of excellence|iimr|icar/.test(l)) return 'Agronomy Fundamentals & Institutes'
    return s
  }
  if (chapterId === 11) {
    if (/pmfme|pm[\s-]*kisan|pm[\s-]*kmy|pmfby|mgnrega|pkvy|sampada|nbhm|sweet\s*revolution|fasal|scheme|subsidy|insurance|employment/.test(l)) return 'Flagship Schemes & Missions'
    if (/nabard|credit|psl|priority\s*sector|financial|subsidiar/.test(l)) return 'NABARD, Agri Credit & PSL'
    if (/msp|cacp|price\s*policy|marketing|hedging|value\s*chain|export|apeda/.test(l)) return 'Agri Marketing, MSP & Exports'
    if (/census|land\s*holding|demographic|macro|statistic|workforce/.test(l)) return 'Census, Landholding & Macro Data'
    if (/farming\s*system|cooperative|sustainable|intensification|organic|natural\s*farming/.test(l)) return 'Farming Systems & Sustainability'
    if (/farm\s*management|economics|break[\s-]*even/.test(l)) return 'Farm Management & Economics'
    if (/post[\s-]*harvest|processing|cold\s*chain/.test(l)) return 'Post-Harvest & Agro-Processing'
    if (/plant\s*physiol|morpholog|cell|genetic|biotech|gm\s*crop|propagat/.test(l)) return 'Plant Biology & Biotech Basics'
    if (/instrument|meteorolog|hygrometer|remote\s*sensing/.test(l)) return 'Agromet Instruments & Tech'
    return s
  }
  if (chapterId === 16) {
    if (/erosion|conservation|contour|bund|ridg|watershed|terrac|strip|windbreak|shelterbelt|gully/.test(l)) return 'Soil Erosion & Conservation'
    if (/problem|salin|sodic|alkali|acid\s*soil|reclam|gypsum|lime|salt[\s-]*affect|degradation/.test(l)) return 'Problematic Soils & Reclamation'
    if (/soil\s*health|scheme|card|shm|nmsa/.test(l)) return 'Soil Health Card & Schemes'
    if (/classif|order|soils?\s*of\s*india|black\s*soil|red\s*soil|alluvial|laterite|vertisol|alfisol|entisol|inceptisol|distribution/.test(l)) return 'Soils of India & Classification'
    if (/formation|weather|petrolog|rock|mineral|horizon|profile|pedolog|parent\s*material|dokuchaev/.test(l)) return 'Soil Formation, Rocks & Horizons'
    if (/texture|structure|sand|silt|clay\s*mineral|colloid|cec|exchange|organic|humus|compost|vermicompost|c:n/.test(l)) return 'Soil Texture, Colloids & Organic Matter'
    if (/water|moisture|hygroscop|capillary|field\s*capacity|wilting|pf\s*curve|tensiometer|infiltrat|percolat|drainage/.test(l)) return 'Soil Water & Moisture Constants'
    if (/physical|chemical|porosit|density|ec\b|electrical\s*conductivity|ph\b|colour|color|temperature|aeration|nutrient|fertilizer/.test(l)) return 'Soil Properties & Chemistry'
    return s
  }
  if (chapterId === 12) {
    if (/post[\s-]*harvest|preserv|grading|pre[\s-]*cool|de[\s-]*green|storage|rip|packaging|processing/.test(l)) return 'Post-Harvest Management & Preservation'
    if (/propagat|prun|train|planting|quincunx|orchard|tissue\s*culture|graft|budd|layer/.test(l)) return 'Propagation, Pruning & Planting Systems'
    if (/scheme|nhb|midh|chaman|operation\s*green|institution|subsid|protected\s*cultiv|greenhouse/.test(l)) return 'Horticulture Schemes & Institutions'
    if (/statistic|production|trade|export|ranking|state/.test(l)) return 'Horticulture Stats & Trade'
    if (/disease|pest|patholog|mildew|damping|disorder|deficienc/.test(l)) return 'Diseases, Pests & Disorders'
    if (/floricult|flower|ornamental|carnation|rose|mushroom/.test(l)) return 'Floriculture & Mushrooms'
    if (/plantation|coffee|tea|coconut|spice|cardamom|aromatic|medicinal/.test(l)) return 'Plantation, Spices & Medicinal Crops'
    if (/vegetable|olericult/.test(l)) return 'Vegetable Crops (Olericulture)'
    if (/fruit|pomolog|mango|banana|citrus|grape|apple|strawberry|papaya|guava|variety|variet|breeding|genetic|scientific\s*name|botanical/.test(l)) return 'Fruit Crops, Varieties & Botany'
    if (/branch|definition|fundamental|classification/.test(l)) return 'Branches & Fundamentals'
    return s
  }
  if (chapterId === 8) {
    if (/ict|portal|digital|app|kisan\s*call|mobile|e[\s-]*nam|extension\s*tech/.test(l)) return 'ICT & Digital Extension'
    if (/teaching|method|demonstration|adoption|diffusion|communication|visual/.test(l)) return 'Extension Teaching & Adoption'
    if (/kvk|acabc|clinic|atam|atma|program|reform|t&v|training|panchayat|rural\s*institution/.test(l)) return 'Extension Programs & Institutions'
    return s
  }
  if (chapterId === 9) {
    if (/policy|legislat|act|conserv|compensatory|fsl|isfr|state\s*of\s*forest/.test(l)) return 'Forest Policy, Acts & ISFR'
    if (/silvicult|nursery|propagat|pruning|regeneration|coppice|taungya/.test(l)) return 'Silviculture & Forest Management'
    if (/agroforest|agri[\s-]*silv|silvi[\s-]*past|alley|windbreak|shelterbelt|social\s*forest/.test(l)) return 'Agroforestry Systems'
    if (/tree|species|taxonomy|timber|wood/.test(l)) return 'Forestry Species & Taxonomy'
    return s
  }
  if (chapterId === 13) {
    if (/micro|drip|sprinkler|fertigat/.test(l)) return 'Micro Irrigation (Drip & Sprinkler)'
    if (/project|major|medium|minor|cca|command|pmksy/.test(l)) return 'Irrigation Projects & Schemes'
    if (/quality|salin|sar|rsc|ec\b/.test(l)) return 'Irrigation Water Quality'
    if (/surface|furrow|basin|border|flood|check|sub[\s-]*surface/.test(l)) return 'Irrigation Methods'
    if (/efficiency|metric|duty|delta|base\s*period|schedul|drainage/.test(l)) return 'Water Use Efficiency & Drainage'
    return s
  }
  if (chapterId === 18) {
    if (/scheme|pmmsy|blue\s*revolution|policy|nfdb/.test(l)) return 'Fisheries Schemes & Policy'
    if (/water\s*quality|dissolved\s*oxygen|ph|ammonia|alkalin|pond/.test(l)) return 'Aquaculture Water Quality'
    if (/aquaculture|culture|composite|biofloc|ras|cage|pen|shrimp|carp/.test(l)) return 'Aquaculture Systems & Practices'
    if (/weed|disease|health|feed/.test(l)) return 'Fish Health, Feed & Weed Mgmt'
    if (/marine|inland|brackish|classif|species|carp|catfish/.test(l)) return 'Fish Species & Classification'
    return s
  }
  if (chapterId === 21) {
    if (/climate|greenhouse|ghg|convention|unfccc|paris|cop|net[\s-]*zero|napcc|policy/.test(l)) return 'Climate Change, GHGs & Policy'
    if (/ecosystem|biodivers|food\s*chain|trophic|biome|wetland|ramsar/.test(l)) return 'Ecosystems & Biodiversity'
    return s
  }
  if (chapterId === 19) {
    if (/biofertil|rhizob|azotobacter|azospirill|psb|mycorrhiz|azolla|bga/.test(l)) return 'Biofertilizers'
    if (/nitrogen|urea|dap|mop|ssp|water[\s-]*soluble|chemical|npk|nano/.test(l)) return 'Chemical & Nano Fertilizers'
    if (/organic|manure|fym|compost|green\s*manure/.test(l)) return 'Organic Manures'
    return s
  }
  if (chapterId === 15) {
    if (/certif|class|breeder|foundation|nucleus|tag|color|colour/.test(l)) return 'Seed Classes & Certification'
    if (/storage|gene\s*bank|cryo|viable|dormancy|germination|purity|test/.test(l)) return 'Seed Testing, Storage & Dormancy'
    if (/replacement|srr|processing|machinery|act/.test(l)) return 'SRR, Processing & Seed Act'
    return s
  }
  if (chapterId === 14) {
    if (/deficienc|symptom|toxicity|hidden\s*hunger|indicator/.test(l)) return 'Deficiency Symptoms & Disorders'
    if (/essential|macro|micro|function|role|mobility|arnon/.test(l)) return 'Essential Nutrients & Functions'
    return s
  }
  if (chapterId === 20 || chapterId === 7) {
    if (/storage|silo|pusa\s*bin|bukhari|kothi|post[\s-]*harvest/.test(l)) return 'Grain Storage Structures'
    if (/tractor|engine|power|pto|transmission|hp|energy|efficiency/.test(l)) return 'Farm Power, Tractor & Energy'
    if (/tillage|plough|harrow|cultivat|rotavator|sowing|drill|planter|harvester|thresher|combine|sprayer|duster/.test(l)) return 'Implements & Machinery'
    if (/econom|cost|depreciat|field\s*capacity/.test(l)) return 'Farm Machinery Economics'
    return s
  }
  return s
}

// Evergreen Core Basics Whitelist per chapter
const EVERGREEN_RULES_BY_CHAPTER = {
  17: [
    {
      name: 'NABARD / Flagship Schemes / MSP / Insurance',
      re: /\b(nabard|pmfby|pradhan mantri fasal bima|msp|minimum support price|cacp|pkvy|paramparagat|bpkp|bhartiya prakritik|natural farming|kcc|kisan credit|zero budget)\b/i,
      preferMustDo: true,
    },
    {
      name: 'Cropping Systems Core Definitions',
      re: /\b(intercrop|relay\s*crop|mixed\s*crop|multiple\s*crop|crop\s*rotation|sequential\s*crop|strip\s*crop|alley\s*crop|smother\s*crop|trap\s*crop|catch\s*crop|nurse\s*crop|ratoon|cropping\s*intensity|land\s*equivalent\s*ratio|\bler\b|companion\s*crop)\b/i,
      preferMustDo: true,
    },
    {
      name: 'Cropping Seasons (Kharif / Rabi / Zaid)',
      re: /\b(kharif|rabi|zaid|cropping\s*season|sowing\s*time|harvesting\s*time|rabi\s*marketing)\b/i,
      preferMustDo: true,
    },
    {
      name: 'Dryland vs Rainfed Rainfall Thresholds',
      re: /\b(dry\s*farming|dryland\s*farming|rainfed\s*farming|aridity|drought|750\s*mm|1150\s*mm|moisture\s*availability\s*index)\b/i,
      preferMustDo: true,
    },
    {
      name: 'Tillage Core Fundamentals',
      re: /\b(primary\s*tillage|secondary\s*tillage|zero\s*tillage|minimum\s*tillage|conservation\s*tillage|sub[\s-]*soiling|puddling|blind\s*tillage|tilth|father\s*of\s*tillage|jethro\s*tull)\b/i,
      preferMustDo: true,
    },
    {
      name: 'Organic Farming & Mulching Basics',
      re: /\b(organic\s*farming|sikkim|mulching|mulch|green\s*manur|crop\s*residue|vermicompost|azolla|rhizobium)\b/i,
      preferMustDo: true,
    },
    {
      name: 'Agro-Climatic Zones of India',
      re: /\b(agro[\s-]*climatic\s*zone|agro[\s-]*ecological|planning\s*commission.*15|15\s*zones|20\s*zones|icar.*zones)\b/i,
      preferMustDo: true,
    },
    {
      name: 'Botanical Names & Composition of Major Crops',
      re: /\b(botanical\s*name|scientific\s*name|family\s*of|chromosome\s*number|oil\s*content|protein\s*content|origin\s*of|c3\s*plant|c4\s*plant|cam\s*plant|short[\s-]*day|long[\s-]*day|day[\s-]*neutral)\b/i,
      preferMustDo: false,
    },
    {
      name: 'Agrometeorology & Monsoon Basics',
      re: /\b(southwest\s*monsoon|northeast\s*monsoon|dew\s*point|evapotranspiration|albedo|lapse\s*rate|isohyet|isotherm|rain\s*gauge|growing\s*degree\s*day|photo[\s-]*period)\b/i,
      preferMustDo: false,
    },
    {
      name: 'Major Crop Practices (Rice/Wheat/Maize/Pulses/Oilseeds)',
      re: /\b(sri\b|system\s*of\s*rice|dapog|cri\s*stage|crown\s*root|earthing\s*up|nipping|topping|detasseling|ginning|retting|curing|seed\s*rate|spacing|water\s*requirement|storage\s*moisture|safe\s*moisture)\b/i,
      preferMustDo: false,
    },
  ],
  11: [
    {
      name: 'NABARD / PSL / Flagship Agri Schemes',
      re: /\b(nabard|priority\s*sector|\bpsl\b|pmfme|pm[\s-]*kisan|pm[\s-]*kmy|maandhan|pmfby|mgnrega|pkvy|sampada|nbhm|sweet\s*revolution|fasal|apeda|kcc|kisan\s*credit|fpo|e[\s-]*nam)\b/i,
      preferMustDo: true,
    },
    {
      name: 'MSP, CACP & Agri Marketing Basics',
      re: /\b(msp|minimum\s*support\s*price|cacp|hedging|forward\s*contract|futures|backward\s*linkage|forward\s*linkage|break[\s-]*even|opportunity\s*cost|diminishing\s*return|marginal\s*cost)\b/i,
      preferMustDo: true,
    },
    {
      name: 'Landholding Classification & Census Basics',
      re: /\b(marginal\s*farmer|small\s*farmer|semi[\s-]*medium|large\s*farmer|operational\s*holding|agriculture\s*census|census\s*2011|rural\s*area|workforce)\b/i,
      preferMustDo: true,
    },
    {
      name: 'Farming Systems & Revolutions',
      re: /\b(cooperative\s*farming|collective\s*farming|peasant\s*farming|state\s*farming|capitalist\s*farming|sustainable\s*agriculture|organic\s*farming|precision\s*farming|green\s*revolution|white\s*revolution|blue\s*revolution|yellow\s*revolution|silver\s*revolution|evergreen\s*revolution)\b/i,
      preferMustDo: true,
    },
    {
      name: 'GM Crops, Instruments & Core Science',
      re: /\b(bt\s*cotton|gm\s*crop|dmh[\s-]*11|hygrometer|anemometer|barometer|rain\s*gauge|tensiometer|psychrometer|photoperiodism|vernalization|rhizome|mitosis|meiosis|nucleus)\b/i,
      preferMustDo: false,
    },
  ],
  16: [
    {
      name: 'Soil Health Card & Flagship Schemes',
      re: /\b(soil\s*health\s*card|\bshc\b|nmsa|soil\s*health\s*management|nabard|12\s*parameters|2015.*soil)\b/i,
      preferMustDo: true,
    },
    {
      name: 'Problematic Soils (Saline / Sodic / Acid) & Reclamation',
      re: /\b(saline[\s-]*sodic|saline[\s-]*alkali|sodic\s*soil|alkali\s*soil|acid\s*soil|gypsum|lime\s*requirement|esp\b|sar\b|usar|reh|kallar|reclamation\s*of)\b/i,
      preferMustDo: true,
    },
    {
      name: 'Water Erosion Stages & Conservation',
      re: /\b(splash\s*erosion|sheet\s*erosion|rill\s*erosion|gully\s*erosion|contour\s*bund|contour\s*farming|tied\s*ridg|watershed|usle|shelterbelt|bench\s*terrac)\b/i,
      preferMustDo: true,
    },
    {
      name: 'Major Soils of India & Soil Orders',
      re: /\b(alluvial\s*soil|black\s*cotton\s*soil|black\s*soil|red\s*soil|laterite\s*soil|regur|vertisol|inceptisol|alfisol|entisol|mollisol|oxisol|aridisol|bhangar|khadar)\b/i,
      preferMustDo: true,
    },
    {
      name: 'Core Soil Physics & Water Constants',
      re: /\b(particle\s*density|bulk\s*density|porosity|electrical\s*conductivity|2\.65|1\.33|field\s*capacity|wilting\s*point|hygroscopic|capillary\s*water|gravitational\s*water|soil\s*texture|loamy\s*soil|clay\s*mineral|montmorillonite|kaolinite|illite|cec\b|cation\s*exchange)\b/i,
      preferMustDo: false,
    },
    {
      name: 'Soil Formation, Weathering & Organic Matter',
      re: /\b(dokuchaev|pedology|edaphology|soil\s*horizon|o\s*horizon|a\s*horizon|b\s*horizon|vermicompost|c\s*:\s*n\s*ratio|humus|sedimentary\s*rock|igneous\s*rock|metamorphic\s*rock)\b/i,
      preferMustDo: false,
    },
  ],
  12: [
    {
      name: 'Horticulture Schemes & Institutions',
      re: /\b(national\s*horticulture\s*board|\bnhb\b|\bmidh\b|chaman|operation\s*greens|nabard|protected\s*cultivation|polyhouse|greenhouse\s*subsidy|national\s*horticulture\s*mission)\b/i,
      preferMustDo: true,
    },
    {
      name: 'Orchard Planting Systems & Propagation',
      re: /\b(quincunx|hexagonal\s*system|square\s*system|triangular\s*system|contour\s*system|pruning|training\s*system|grafting|budding|air\s*layering|hardening|tissue\s*culture|micropropagation|rootstock)\b/i,
      preferMustDo: true,
    },
    {
      name: 'Post-Harvest Management & Preservation',
      re: /\b(de[\s-]*greening|pre[\s-]*cooling|grading|climacteric|non[\s-]*climacteric|kms|potassium\s*metabisulphite|sodium\s*benzoate|blanching|canning|jam|jelly|marmalade|pectin|brix|tss|zero\s*energy\s*cool)\b/i,
      preferMustDo: true,
    },
    {
      name: 'Botanical / Scientific Names & Families',
      re: /\b(botanical\s*name|scientific\s*name|family\s*of|chromosome\s*number|fragaria|strawberry|carnation|cardamom|queen\s*of\s*spices|king\s*of\s*fruits|origin\s*of)\b/i,
      preferMustDo: true,
    },
    {
      name: 'Major Branches & Core Fruit/Veg Facts',
      re: /\b(pomology|olericulture|floriculture|citriculture|viticulture|arboriculture|parthenocarpy|seedlessness|polyembryony|alternate\s*bearing|spongy\s*tissue|black\s*tip|malformation|button\s*mushroom|agaricus)\b/i,
      preferMustDo: false,
    },
    {
      name: 'Major Horticulture Diseases & Pests',
      re: /\b(powdery\s*mildew|downy\s*mildew|damping\s*off|panama\s*wilt|bunchy\s*top|citrus\s*canker|anthracnose|papaya\s*ring\s*spot|fruit\s*fly|mango\s*hopper)\b/i,
      preferMustDo: false,
    },
  ],
  8: [
    { name: 'Flagship Extension Programs & ICT', re: /\b(kvk|krishi\s*vigyan|acabc|agri[\s-]*clinic|atma|kisan\s*call|e[\s-]*nam|ict|m[\s-]*kisan|lab\s*to\s*land|t\s*&\s*v|training\s*and\s*visit|panchayati\s*raj|nabard)\b/i, preferMustDo: true },
    { name: 'Adoption, Diffusion & Teaching Methods', re: /\b(result\s*demonstration|method\s*demonstration|diffusion|adopter|innovator|early\s*adopter|laggard|individual\s*contact|group\s*contact|mass\s*contact)\b/i, preferMustDo: true },
  ],
  9: [
    { name: 'Forest Policy, ISFR & Acts', re: /\b(national\s*forest\s*policy|33%|isfr|state\s*of\s*forest|forest\s*conservation\s*act|indian\s*forest\s*act|campa|social\s*forestry)\b/i, preferMustDo: true },
    { name: 'Agroforestry Systems & Silviculture', re: /\b(agri[\s-]*silviculture|silvi[\s-]*pastoral|agri[\s-]*horti|taungya|alley\s*cropping|windbreak|shelterbelt|coppice|pollarding|silviculture)\b/i, preferMustDo: true },
  ],
  13: [
    { name: 'Micro Irrigation & PMKSY', re: /\b(drip\s*irrigation|sprinkler|micro\s*irrigation|pmksy|per\s*drop\s*more\s*crop|fertigation|water\s*use\s*efficiency|major\s*irrigation|medium\s*irrigation|minor\s*irrigation|cca|culturable\s*command)\b/i, preferMustDo: true },
    { name: 'Irrigation Metrics & Water Quality', re: /\b(duty|delta|base\s*period|sar\b|rsc\b|border\s*strip|furrow|check\s*basin|sub[\s-]*surface)\b/i, preferMustDo: false },
  ],
  18: [
    { name: 'PMMSY & Fisheries Schemes', re: /\b(pmmsy|matsya\s*sampada|blue\s*revolution|nfdb|nabard|fidf|kcc.*fish)\b/i, preferMustDo: true },
    { name: 'Composite Fish Culture & Core Species', re: /\b(composite\s*fish|indian\s*major\s*carp|\bimc\b|catla|rohu|mrigal|biofloc|ras\b|dissolved\s*oxygen|brackish|inland|marine|aquaculture|exotic\s*carp)\b/i, preferMustDo: true },
  ],
  21: [
    { name: 'Climate Conventions & GHGs', re: /\b(unfccc|paris\s*agreement|kyoto|cop\s*\d+|ghg|greenhouse\s*gas|methane|nitrous\s*oxide|napcc|net[\s-]*zero|ramsar|wetland|biodiversity|ecosystem)\b/i, preferMustDo: true },
  ],
  19: [
    { name: 'Fertilizer Nutrient Content & Biofertilizers', re: /\b(urea|46%|dap|18[\s-]*46|mop|ssp|potash|nano\s*urea|neem\s*coated|rhizobium|azotobacter|azospirillum|psb|azolla|bga|blue\s*green\s*algae|mycorrhiza|biofertilizer)\b/i, preferMustDo: true },
  ],
  15: [
    { name: 'Seed Classes, Tags & Certification', re: /\b(nucleus\s*seed|breeder\s*seed|foundation\s*seed|certified\s*seed|truthfully\s*labelled|tag\s*colour|tag\s*color|golden\s*yellow|white\s*tag|azure\s*blue|seed\s*replacement|srr|isolation\s*distance|germination|seed\s*act)\b/i, preferMustDo: true },
  ],
  14: [
    { name: 'Essential Nutrients & Deficiency Symptoms', re: /\b(arnon|essential\s*nutrient|17\s*essential|macro[\s-]*nutrient|micro[\s-]*nutrient|nitrogen|phosphorus|potassium|zinc|iron|boron|molybdenum|chlorosis|necrosis|khaira|whiptail|little\s*leaf|hidden\s*hunger|deficiency)\b/i, preferMustDo: true },
  ],
  20: [
    { name: 'Core Implements & Tractor Basics', re: /\b(mould\s*board|mb\s*plough|disc\s*plough|subsoiler|rotavator|seed\s*drill|zero\s*till|combine\s*harvester|thresher|knapsack\s*sprayer|power\s*tiller|pto|field\s*capacity|custom\s*hiring|smam)\b/i, preferMustDo: true },
  ],
  7: [
    { name: 'Storage Structures & Farm Power', re: /\b(pusa\s*bin|bukhari|kothi|silo|cap\s*storage|fci|warehouse|grain\s*storage|four[\s-]*stroke|two[\s-]*stroke|diesel\s*engine|horsepower|brake\s*horse|drawbar|pto|efficiency)\b/i, preferMustDo: true },
  ],
  22: [
    { name: 'Flagship Rural & Agri Schemes', re: /\b(day[\s-]*nrlm|nrlm|jal\s*jeevan|swachh\s*bharat|e[\s-]*nam|pm[\s-]*kisan|mgnrega|pmay|nabard|pmgsy|ddu[\s-]*gky|tribal|shg|fpo|msp|pmfby|priority\s*sector)\b/i, preferMustDo: true },
  ],
}

const CHAPTER_SPECIFIC_PROMPT_NOTES = {
  17: `
SPECIFIC CALIBRATION FOR AGRONOMY:
- High-priority staples eligible for "Must Do":
  * Cropping systems & crop types (intercropping, relay, multiple, smother, trap, catch, strip, mixed, cropping intensity, LER).
  * Organic & natural farming (Sikkim, PKVY, BPKP, leading states, mulching, crop residue).
  * Agro-climatic zones (15 zones, regions like Vindhyan/Haryana/etc.).
  * Dryland vs Dry vs Rainfed rainfall thresholds (750mm, 750–1150mm, >1150mm).
  * Cropping seasons (Kharif/Rabi/Zaid), PMFBY premiums/thresholds, MSP crops.
  * Tillage core types (primary/secondary/zero/minimum/puddling/subsoiling) & Jethro Tull.
  * Rice (SRI, dapog, water requirement), Wheat (CRI stage), Maize, Barley, Groundnut (oil/protein), Soybean, Sugarcane, Cotton, Millets (IIMR).
  * Safe grain storage moisture content, SW monsoon period, dew point.
- Related proximity matches (scientific names of major crops, minor crop traits, weed control concepts, spacing/seed rates, agromet definitions) -> "High Yield".
- Obscure minor regional cultivars, hyper-granular herbicide chemistry/doses, textbook derivations, or niche secondary angles -> "Optional".`,
  11: `
SPECIFIC CALIBRATION FOR BASICS OF AGRICULTURE:
- High-priority staples eligible for "Must Do":
  * NABARD, subsidiaries, PSL targets, flagship schemes (PMFME, PM-KMY, PMFBY, MGNREGA, PKVY, PMKSY/Sampada, NBHM/Sweet Revolution, FASAL, APEDA).
  * MSP / CACP, landholding classification (marginal <1 ha, small 1–2 ha, etc.), Census 2011 rural criteria, agriculture workforce share.
  * Farming systems (cooperative, collective, capitalist, state, sustainable, organic), farm economics (break-even, hedging, value chain linkages).
  * Major revolutions (Green, White, Blue, Yellow, Silver, Golden, Sweet), approved GM crops (Bt cotton), core agromet instruments (hygrometer, etc.).
- Related proximity matches (other agricultural instruments, basic plant physiology/morphology, marketing/economics terms, branches of agriculture, major ICAR/global institutes & days) -> "High Yield".
- Obscure historical trivia, hyper-detailed textbook taxonomy, niche botany/cell-organelle minutiae -> "Optional".`,
  16: `
SPECIFIC CALIBRATION FOR SOIL (LARGE CHAPTER — 1,048 Qs, KEEP MUST DO SHARP ~15–20%!):
- High-priority staples eligible for "Must Do":
  * Water erosion stages (splash -> sheet -> rill -> gully), contour farming/bunding slope limits, tied ridging, watershed management.
  * Problematic soils (saline, sodic/alkali, saline-sodic EC/ESP/pH thresholds, local names Usar/Reh/Kallar, gypsum/lime reclamation).
  * Soil Health Card (12 parameters, launch year 2015, NMSA/SHM).
  * Major soils of India (Alluvial/Khadar/Bhangar, Black/Regur/Vertisol, Red iron-oxide, Laterite) & largest area coverage.
  * Core physical/chemical constants: Bulk density (1.33 g/cm³), Particle density (2.65 g/cm³), porosity formula, EC SI unit (dSm⁻¹), loamy texture, vermicomposting.
- Related proximity matches (other USDA soil orders, clay minerals 1:1 vs 2:1, CEC, soil water constants like field capacity/wilting point/pF, rocks & weathering processes, horizons, C:N ratio, fertilizers/nutrients) -> "High Yield".
- Obscure mineralogy (Bowen's series, rare mineral hardness), complex USLE/Darcy/Stokes/gypsum-math derivations, hyper-granular regional soil trivia, or secondary angles -> "Optional".`,
  12: `
SPECIFIC CALIBRATION FOR HORTICULTURE:
- High-priority staples eligible for "Must Do":
  * Botanical / scientific names & families of major fruits, vegetables, flowers & spices (Strawberry asked 2x! Carnation, Cardamom, Mango, Banana, Citrus, Apple, Pea, etc. — proximity match applies!).
  * Orchard planting systems (Quincunx asked 2x! square, hexagonal, contour), pruning/training, commercial propagation (grafting, budding, layering, coconut, tissue culture hardening).
  * Post-harvest management (de-greening, grading, pre-cooling, climacteric vs non-climacteric, KMS / sodium benzoate preservatives).
  * Schemes & bodies (NHB, MIDH, CHAMAN, Operation Greens), horticulture production stats & top states.
  * Core terms & staples (pomology, olericulture, seedlessness in grapes, button mushroom Agaricus bisporus, major diseases like powdery mildew / damping off).
- Related proximity matches (other fruit/vegetable varieties, physiological disorders, spacing/seed rates, plantation/spice/aromatic crops, other pests/diseases) -> "High Yield".
- Obscure cultivar parentage minutiae, minor ornamental flower trivia, hyper-specific chemical spray ppm doses, or secondary variations -> "Optional".`,
}

function matchEvergreen(text, chapterId) {
  const rules = EVERGREEN_RULES_BY_CHAPTER[chapterId] || []
  for (const r of rules) {
    if (r.re.test(text) && !(r.excludeRe && r.excludeRe.test(text))) return r
  }
  return null
}

function normalizeTier(raw) {
  const s = String(raw || '').trim().toLowerCase().replace(/[\s-]+/g, '_')
  if (s === 'must_do' || s === 'most_important' || s === 'p1') return 'MUST_DO'
  if (s === 'high_yield' || s === 'important' || s === 'p2') return 'HIGH_YIELD'
  return 'OPTIONAL'
}

function dbToLabel(t) {
  if (t === 'MUST_DO') return 'Must Do'
  if (t === 'HIGH_YIELD') return 'High Yield'
  return 'Optional'
}

function scoreRepresentative(item) {
  let s = 0
  if (item.matchType === 'EXACT_REPEATED') s += 50
  else if (item.matchType === 'EVERGREEN_CORE') s += 40
  else if (item.matchType === 'HOT_SUBTOPIC_AND_PATTERN') s += 30
  if (item.confidence === 'HIGH') s += 20
  else if (item.confidence === 'MEDIUM') s += 10
  s += (item.matchedPyqYears?.length || 0) * 8
  if (/list\s*i|match\s+the\s+following/i.test(item.fullText || '')) s += 12
  return s
}

function buildCanonicalBlueprint(chapterBp, chapterId) {
  const merged = {}
  for (const s of chapterBp.subtopics) {
    const cname = canonicalizeSubtopic(s.subtopic, chapterId)
    if (!merged[cname]) {
      merged[cname] = { subtopic: cname, count: 0, years: new Set(), patterns: new Set(), concepts: [] }
    }
    merged[cname].count += s.count
    s.years.forEach(y => merged[cname].years.add(y))
    s.patterns.forEach(p => merged[cname].patterns.add(p))
    for (const c of s.concepts) {
      if (merged[cname].concepts.length < 6) merged[cname].concepts.push(c)
    }
  }
  return Object.values(merged)
    .map(m => ({
      subtopic: m.subtopic,
      count: m.count,
      years: Array.from(m.years).sort(),
      patterns: Array.from(m.patterns),
      concepts: m.concepts,
    }))
    .sort((a, b) => b.count - a.count)
}

function buildPromptBlock(chapterBp, mergedSubtopics, globalPatterns) {
  const subLines = mergedSubtopics
    .map(s => `  - ${s.subtopic}: ${s.count} PYQ hit(s) [${s.years.join(', ')}] | ${s.concepts.slice(0, 4).join('; ')}`)
    .join('\n')
  const patLines = chapterBp.patterns
    .map(p => `  - ${p.patternCategory}: ${p.count} PYQ hit(s) [${p.years.join(', ')}]`)
    .join('\n')
  const pyqLines = chapterBp.pyqs
    .map(p => `  - [${p.year} ${p.phase}] (${canonicalizeSubtopic(p.subtopic, chapterBp.chapterId)}) ${p.coreConcept || p.question_text.slice(0, 100)}`)
    .join('\n')

  return `CHAPTER PYQ BLUEPRINT — ${chapterBp.chapterName} (2021–2025, Phase 1 & 2 equal priority, ${chapterBp.pyqCount} PYQs):

MERGED SUBTOPIC WEIGHTAGE:
${subLines}

PATTERN WEIGHTAGE:
${patLines}

EXACT 5-YEAR PYQs:
${pyqLines}

GLOBAL TOP PATTERNS:
${globalPatterns.slice(0, 10).map(p => `  - ${p.patternCategory} (${p.count} hits)`).join('\n')}`
}

async function tagBatchWithSplit(keyPool, batch, blueprintBlock, chapterName, chapterId, depth = 0) {
  const qLines = batch
    .map(
      (q, i) => `
[Q_${i + 1}]
id: ${q.id}
topic: ${q.topic || ''}
concepts: ${q.concepts?.join(', ') || 'none'}
question: ${q.questionText.replace(/\s+/g, ' ').slice(0, 420)}
options: A) ${q.optionA.slice(0, 75)} | B) ${q.optionB.slice(0, 75)} | C) ${q.optionC.slice(0, 75)} | D) ${q.optionD.slice(0, 75)}${q.optionE ? ` | E) ${q.optionE.slice(0, 75)}` : ''}
correct: ${q.correctAnswer}`
    )
    .join('\n')

  const prompt = `You are a disciplined NABARD Grade A ARD exam curator.
Tag EVERY question below from "${chapterName}" into ONE of **3 tiers ONLY** (NO Skip category!):
- **"Must Do"** (target ~20–28%): Repeated 5-year PYQ concepts, high-weightage subtopic + pattern, or evergreen core staples.
- **"High Yield"** (target ~30–38%): Strong proximity matches (e.g., scientific name of Pea when Barley was asked), important secondary traits, and key variations so Must Do + High Yield together give holistic chapter coverage.
- **"Optional"** (target ~35–48%): Rare/niche facts, minor cultivars, hyper-specific herbicide doses/trivia, or extra repetitions.

${blueprintBlock}
${CHAPTER_SPECIFIC_PROMPT_NOTES[chapterId] || ''}

CORE FACT KEY (for deduplication — keep 1 best representative per atomic fact in "Must Do"):
- Short kebab-case "coreFactKey" (2–5 words), e.g., "intercropping-definition", "pmfby-kharif-premium", "dryland-rainfall-threshold".

Return strictly valid JSON:
{
  "results": [
    {
      "id": 1234,
      "tier": "MUST_DO",
      "matchType": "HOT_SUBTOPIC_AND_PATTERN",
      "coreFactKey": "intercropping-definition",
      "matchedSubtopic": "Cropping Systems & Patterns",
      "matchedPyqYears": [2021, 2023, 2025],
      "reason": "1 crisp sentence explaining why (citing PYQ pattern/years when relevant).",
      "confidence": "HIGH"
    }
  ]
}

Use ONLY "MUST_DO", "HIGH_YIELD", or "OPTIONAL" for "tier". Tag EVERY single question id.

QUESTIONS TO TAG:
${qLines}`

  try {
    const { parsed, keyNum } = await keyPool.callJson({
      systemPrompt: 'You are a strict, accurate NABARD Grade A ARD exam curator using 3 priority tiers.',
      userPrompt: prompt,
      temperature: 0.1,
    })

    const rawResults = Array.isArray(parsed?.results) ? parsed.results : []
    const validIds = new Set(batch.map(q => q.id))
    const mapped = new Map()

    for (const r of rawResults) {
      const id = Number(r?.id)
      if (!validIds.has(id)) continue
      const tier = normalizeTier(r.tier || r.priorityTier)
      const years = Array.isArray(r.matchedPyqYears)
        ? r.matchedPyqYears.map(Number).filter(y => y >= 2020 && y <= 2026)
        : []
      const coreFactKey = String(r.coreFactKey || '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 50) || `q-${id}`

      mapped.set(id, {
        id,
        rawTier: tier,
        tier,
        matchType: String(r.matchType || (tier === 'OPTIONAL' ? 'RARE_ONCE' : 'SUBTOPIC_MATCH')).trim(),
        coreFactKey,
        matchedSubtopic: canonicalizeSubtopic(r.matchedSubtopic || 'General', chapterId),
        matchedPyqYears: Array.from(new Set(years)).sort(),
        reason: String(r.reason || r.priorityReason || '').trim(),
        confidence: ['HIGH', 'MEDIUM', 'LOW'].includes(r.confidence) ? r.confidence : 'HIGH',
      })
    }

    const missing = batch.filter(q => !mapped.has(q.id))
    if (missing.length > 0 && depth < 2 && missing.length < batch.length) {
      const retry = await tagBatchWithSplit(keyPool, missing, blueprintBlock, chapterName, chapterId, depth + 1)
      for (const [k, v] of retry.mapped) mapped.set(k, v)
    }
    return { mapped, keyNum }
  } catch (err) {
    if (batch.length > 5 && depth < 2) {
      const mid = Math.ceil(batch.length / 2)
      const left = await tagBatchWithSplit(keyPool, batch.slice(0, mid), blueprintBlock, chapterName, chapterId, depth + 1)
      const right = await tagBatchWithSplit(keyPool, batch.slice(mid), blueprintBlock, chapterName, chapterId, depth + 1)
      return { mapped: new Map([...left.mapped, ...right.mapped]), keyNum: right.keyNum }
    }
    throw err
  }
}

async function main() {
  const blueprint = JSON.parse(fs.readFileSync(BLUEPRINT_PATH, 'utf8'))
  const chapterBp = blueprint.chapters.find(c => c.chapterId === CHAPTER_ID)
  if (!chapterBp) throw new Error(`Chapter ${CHAPTER_ID} not found in blueprint`)

  const mergedSubtopics = buildCanonicalBlueprint(chapterBp, CHAPTER_ID)
  const keys = getAllGeminiKeys()

  console.log(`=== Stage 2 v3 (3 Tiers + Evergreen + Dedup) — ${chapterBp.chapterName} (Ch ${CHAPTER_ID}) ===`)
  console.log(`Model: ${MODEL} | Keys: ${keys.length} | Batch: ${BATCH_SIZE} | Concurrency: ${CONCURRENCY}`)

  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
  const qRes = await pool.query(
    `
    SELECT
      q.id,
      q."questionText",
      q."optionA",
      q."optionB",
      q."optionC",
      q."optionD",
      q."optionE",
      q."correctAnswer",
      q.topic,
      COALESCE(ARRAY_AGG(cc.term) FILTER (WHERE cc.term IS NOT NULL), ARRAY[]::text[]) AS concepts
    FROM "Question" q
    JOIN "Quiz" z ON z.id = q."quizId"
    LEFT JOIN "_ChapterConceptToQuestion" cq ON cq."B" = q.id
    LEFT JOIN "ChapterConcept" cc ON cc.id = cq."A"
    WHERE z."chapterId" = $1 AND q."isHidden" = false
    GROUP BY q.id
    ORDER BY q.id ASC
    `,
    [CHAPTER_ID]
  )

  const questions = qRes.rows
  const fullTextById = new Map(questions.map(q => [q.id, q.questionText || '']))

  let checkpoint = RESET
    ? { chapterId: CHAPTER_ID, model: MODEL, taggedById: {}, failedIds: [], updatedAt: null }
    : loadCheckpoint(CHECKPOINT_PATH, { chapterId: CHAPTER_ID, model: MODEL, taggedById: {}, failedIds: [], updatedAt: null })

  const pending = questions.filter(q => !checkpoint.taggedById[q.id])
  console.log(`Loaded: ${questions.length} | Already tagged: ${Object.keys(checkpoint.taggedById).length} | Pending: ${pending.length}`)

  const promptBlock = buildPromptBlock(chapterBp, mergedSubtopics, blueprint.globalPatterns || [])

  if (pending.length > 0) {
    const keyPool = new GeminiKeyPool(keys, { model: MODEL, cooldownMs: 5000 })
    const batches = []
    for (let i = 0; i < pending.length; i += BATCH_SIZE) {
      batches.push(pending.slice(i, i + BATCH_SIZE))
    }

    const startTime = Date.now()
    let completed = 0
    const rawCounts = { MUST_DO: 0, HIGH_YIELD: 0, OPTIONAL: 0 }
    for (const v of Object.values(checkpoint.taggedById)) {
      if (rawCounts[v.rawTier] !== undefined) rawCounts[v.rawTier]++
    }

    await runWithConcurrency(batches, CONCURRENCY, async (batch, batchIdx) => {
      try {
        const { mapped, keyNum } = await tagBatchWithSplit(keyPool, batch, promptBlock, chapterBp.chapterName, CHAPTER_ID)
        for (const [id, tag] of mapped) {
          const orig = batch.find(b => b.id === id)
          checkpoint.taggedById[id] = {
            ...tag,
            questionSnippet: orig?.questionText?.replace(/\s+/g, ' ').slice(0, 120),
          }
          if (rawCounts[tag.rawTier] !== undefined) rawCounts[tag.rawTier]++
        }
        for (const q of batch) {
          if (!mapped.has(q.id) && !checkpoint.failedIds.includes(q.id)) checkpoint.failedIds.push(q.id)
        }
        completed += batch.length
        checkpoint.updatedAt = new Date().toISOString()
        saveCheckpoint(CHECKPOINT_PATH, checkpoint)

        console.log(
          renderProgressBar({
            done: completed,
            total: pending.length,
            startTime,
            extra: `MD:${rawCounts.MUST_DO} HY:${rawCounts.HIGH_YIELD} OP:${rawCounts.OPTIONAL} | Key#${keyNum} | Retries:${keyPool.retries}(429:${keyPool.rateLimits})`,
          })
        )
      } catch (err) {
        console.log(`[ERROR] Batch ${batchIdx + 1}/${batches.length} failed: ${err.message}`)
        for (const q of batch) {
          if (!checkpoint.failedIds.includes(q.id)) checkpoint.failedIds.push(q.id)
        }
        completed += batch.length
        saveCheckpoint(CHECKPOINT_PATH, checkpoint)
      }
    })
  }

  // ===== APPLY EVERGREEN FLOOR + DEDUPLICATION =====
  let evergreenPromoted = 0
  const items = Object.values(checkpoint.taggedById).map(q => {
    const fullText = fullTextById.get(q.id) || q.questionSnippet || ''
    const rule = matchEvergreen(`${fullText} ${q.coreFactKey || ''}`, CHAPTER_ID)

    let tier = q.rawTier
    let matchType = q.matchType
    let reason = q.reason || ''
    let isEvergreen = false

    if (rule) {
      isEvergreen = true
      if (tier === 'OPTIONAL') {
        tier = rule.preferMustDo ? 'MUST_DO' : 'HIGH_YIELD'
        matchType = 'EVERGREEN_CORE'
        reason = `Evergreen core basic (${rule.name}). ${reason}`.trim()
        evergreenPromoted++
      }
    }

    return {
      ...q,
      fullText,
      tier,
      matchType,
      reason,
      isEvergreen,
    }
  })

  // Keep best 1 representative per coreFactKey in MUST_DO
  const mustDoByFact = {}
  for (const it of items) {
    if (it.tier === 'MUST_DO') {
      const k = it.coreFactKey || `q-${it.id}`
      if (!mustDoByFact[k]) mustDoByFact[k] = []
      mustDoByFact[k].push(it)
    }
  }

  let dedupedToHY = 0
  let dedupedToOP = 0
  for (const [factKey, group] of Object.entries(mustDoByFact)) {
    if (group.length <= 1) continue
    group.sort((a, b) => scoreRepresentative(b) - scoreRepresentative(a))
    for (let i = 1; i < group.length; i++) {
      const it = group[i]
      if (i <= 2 || it.isEvergreen) {
        it.tier = 'HIGH_YIELD'
        if (it.matchType !== 'EVERGREEN_CORE') it.matchType = 'SECONDARY_VARIATION'
        it.reason = `${it.reason} [Additional angle of '${factKey}']`.trim()
        dedupedToHY++
      } else {
        it.tier = 'OPTIONAL'
        it.matchType = 'SECONDARY_VARIATION'
        it.reason = `${it.reason} [Extra variation of '${factKey}']`.trim()
        dedupedToOP++
      }
    }
  }

  // ===== FAST BATCHED UPSERT TO SUPABASE QuestionPriority =====
  console.log(`Upserting ${items.length} rows into QuestionPriority...`)
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const BATCH = 100
    for (let i = 0; i < items.length; i += BATCH) {
      const slice = items.slice(i, i + BATCH)
      const values = []
      const placeholders = slice.map((it, idx) => {
        const base = idx * 10
        values.push(
          it.id,
          CHAPTER_ID,
          it.tier,
          it.matchedSubtopic || 'General',
          it.coreFactKey || `q-${it.id}`,
          it.matchType || 'RARE_ONCE',
          Array.isArray(it.matchedPyqYears) ? it.matchedPyqYears : [],
          it.reason || '',
          Boolean(it.isEvergreen),
          it.confidence || 'HIGH'
        )
        return `($${base + 1},$${base + 2},$${base + 3},$${base + 4},$${base + 5},$${base + 6},$${base + 7}::integer[],$${base + 8},$${base + 9},false,$${base + 10},CURRENT_TIMESTAMP)`
      })
      await client.query(
        `
        INSERT INTO "QuestionPriority" (
          "questionId", "chapterId", "tier", "subtopic", "coreFactKey",
          "matchType", "matchedPyqYears", "reason", "isEvergreen",
          "isAdminOverride", "confidence", "updatedAt"
        ) VALUES ${placeholders.join(',')}
        ON CONFLICT ("questionId") DO UPDATE SET
          "chapterId" = EXCLUDED."chapterId",
          "tier" = EXCLUDED."tier",
          "subtopic" = EXCLUDED."subtopic",
          "coreFactKey" = EXCLUDED."coreFactKey",
          "matchType" = EXCLUDED."matchType",
          "matchedPyqYears" = EXCLUDED."matchedPyqYears",
          "reason" = EXCLUDED."reason",
          "isEvergreen" = EXCLUDED."isEvergreen",
          "confidence" = EXCLUDED."confidence",
          "updatedAt" = CURRENT_TIMESTAMP
        WHERE "QuestionPriority"."isAdminOverride" = false
        `,
        values
      )
    }
    await client.query('COMMIT')
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  } finally {
    client.release()
  }
  await pool.end()

  // Compute stats & gaps
  const counts = { MUST_DO: 0, HIGH_YIELD: 0, OPTIONAL: 0 }
  let evergreenCount = 0
  const supplyBySub = {}

  for (const it of items) {
    counts[it.tier] = (counts[it.tier] || 0) + 1
    if (it.isEvergreen) evergreenCount++
    const k = (it.matchedSubtopic || 'General').toLowerCase().trim()
    if (!supplyBySub[k]) supplyBySub[k] = { total: 0, MUST_DO: 0, HIGH_YIELD: 0, OPTIONAL: 0 }
    supplyBySub[k].total++
    supplyBySub[k][it.tier]++
  }

  const gaps = mergedSubtopics.map(sub => {
    const k = sub.subtopic.toLowerCase().trim()
    const sv = supplyBySub[k] || { total: 0, MUST_DO: 0, HIGH_YIELD: 0, OPTIONAL: 0 }
    let status = 'Well Covered'
    if (sub.count >= 2 && sv.total <= 3) status = 'CRITICAL GAP'
    else if (sub.count >= 2 && sv.total <= 8) status = 'UNDER-COVERED'
    else if (sub.count === 1 && sv.total === 0) status = 'MISSING'
    return {
      subtopic: sub.subtopic,
      pyqHits: sub.count,
      pyqYears: sub.years,
      ardshalaTotal: sv.total,
      mustDo: sv.MUST_DO,
      highYield: sv.HIGH_YIELD,
      status,
      sampleConcepts: sub.concepts.slice(0, 4),
    }
  })

  saveCheckpoint(RESULTS_JSON_PATH, {
    generatedAt: new Date().toISOString(),
    chapterId: CHAPTER_ID,
    chapterName: chapterBp.chapterName,
    model: MODEL,
    totalQuestions: questions.length,
    taggedCount: items.length,
    counts,
    evergreenCount,
    evergreenPromoted,
    dedupedToHY,
    dedupedToOP,
    gaps,
  })

  let md = `# Last Minute Practice — ${chapterBp.chapterName} (v3 Final, 3 Tiers + Evergreen)\n\n`
  md += `- **Model:** \`${MODEL}\`\n`
  md += `- **Published to Supabase:** ${items.length} / ${questions.length}\n`
  md += `- **PYQ Hits (5 yrs):** ${chapterBp.pyqCount} (${chapterBp.years.join(', ')})\n`
  md += `- **Evergreen Core Basics Protected:** ${evergreenCount} (Promoted: ${evergreenPromoted})\n`
  md += `- **Deduplicated from Must Do:** ${dedupedToHY} → High Yield, ${dedupedToOP} → Optional\n\n`

  md += `## Final 3-Tier Distribution\n\n`
  md += `| Tier | Count | Share |\n| --- | ---: | ---: |\n`
  for (const t of ['MUST_DO', 'HIGH_YIELD', 'OPTIONAL']) {
    md += `| **${dbToLabel(t)}** | ${counts[t]} | ${((counts[t] / items.length) * 100).toFixed(1)}% |\n`
  }
  const core = counts.MUST_DO + counts.HIGH_YIELD
  md += `| *Must Do + High Yield (Holistic)* | *${core}* | *${((core / items.length) * 100).toFixed(1)}%* |\n\n`

  md += `## Admin Content Gap Analysis\n\n`
  md += `| Subtopic | PYQ Hits | Years | Ardshala Qs | Must Do | High Yield | Status |\n`
  md += `| --- | ---: | --- | ---: | ---: | ---: | --- |\n`
  for (const g of gaps) {
    md += `| ${g.subtopic} | ${g.pyqHits} | ${g.pyqYears.join(', ')} | ${g.ardshalaTotal} | ${g.mustDo} | ${g.highYield} | **${g.status}** |\n`
  }

  md += `\n## Calibration Samples (5 per Tier)\n\n`
  for (const t of ['MUST_DO', 'HIGH_YIELD', 'OPTIONAL']) {
    md += `### ${dbToLabel(t)}\n\n`
    for (const s of items.filter(i => i.tier === t).slice(0, 5)) {
      md += `- **Q#${s.id}** (\`${s.coreFactKey}\`${s.isEvergreen ? ', Evergreen' : ''}): *${s.questionSnippet}...*\n  - **Why:** ${s.reason}\n`
    }
    md += `\n`
  }

  fs.writeFileSync(REPORT_MD_PATH, md, 'utf8')
  console.log(`\n=== ${chapterBp.chapterName.toUpperCase()} v3 COMPLETE & LIVE ===`)
  console.log(`MUST_DO=${counts.MUST_DO} | HIGH_YIELD=${counts.HIGH_YIELD} | OPTIONAL=${counts.OPTIONAL} | Holistic(MD+HY)=${core}/${items.length}`)
  console.log(`Report: ${REPORT_MD_PATH}`)
}

main().catch(err => {
  console.error('Fatal error:', err)
  process.exit(1)
})
