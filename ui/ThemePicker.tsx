/* Adapted from Daniel Miessler’s LifeOS Pulse (b0f3e245):
   src/lib/themes.ts, src/lib/theme-preview.ts, src/components/ThemePicker.tsx,
   src/components/theme/ThemeGallery.tsx, src/components/theme/ThemeCard.tsx.
   See THIRD_PARTY_NOTICES.md. */
import {useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent} from "react"
import {createPortal} from "react-dom"
import {Check, ChevronDown, Moon, Palette as PaletteIcon, Sun} from "lucide-react"

export type Mode = "dark" | "light"
export type Palette = {
  abyss: string; midnight: string; navy: string; lapis: string; lead: string; slate: string
  pewter: string; ash: string; bone: string; halo: string
  hand: string; flare: string; warn: string; glow: string
  series: readonly [string, string, string, string, string, string, string, string]
}
export type ThemeGroup = "pulse" | "classic" | "modern"
export type Theme = {id: string; name: string; group: ThemeGroup; blurb: string; dark: Palette; light: Palette}

export const THEME_GROUPS: readonly {id: ThemeGroup; name: string; blurb: string}[] = [
  {id: "pulse", name: "Pulse 仪表", blurb: "为 Pulse 仪表原生设计的配色"},
  {id: "classic", name: "编辑器经典", blurb: "经典编辑器配色，重新校准对比度"},
  {id: "modern", name: "现代精选", blurb: "现代流行配色，重新校准对比度"},
]

export const THEMES: readonly Theme[] = (
[
{
"id": "halo",
"name": "Halo",
"group": "pulse",
"blurb": "深空蓝底，配荧光黄绿指针",
"dark": {
"abyss": "#010309",
"midnight": "#020511",
"navy": "#0E2149",
"lapis": "#1D4089",
"lead": "#283B63",
"slate": "#41547F",
"pewter": "#8796B6",
"ash": "#AFBBD4",
"bone": "#DDE3EE",
"halo": "#F4F5EF",
"hand": "#D4FF2A",
"flare": "#FF5D3A",
"warn": "#FF9A7A",
"glow": "#AAC4FF",
"series": [
"#FF8BD0",
"#8CB8FF",
"#5BE3A4",
"#FFC75A",
"#B9A0FF",
"#4ED6EA",
"#FF6F66",
"#FF9E45"
]
},
"light": {
"abyss": "#F4F7FD",
"midnight": "#DFE8FA",
"navy": "#D4DEF2",
"lapis": "#BACDF6",
"lead": "#BCC9E4",
"slate": "#9AA7C3",
"pewter": "#546589",
"ash": "#35466E",
"bone": "#1F305A",
"halo": "#0A1430",
"hand": "#4F6900",
"flare": "#D2381A",
"warn": "#B4440F",
"glow": "#2F5BD8",
"series": [
"#C15397",
"#2F5BD8",
"#078C5C",
"#857800",
"#856CC6",
"#008797",
"#D84B45",
"#B85E00"
]
}
},
{
"id": "phosphor",
"name": "Phosphor",
"group": "pulse",
"blurb": "黑玻上的示波器绿与琥珀指针",
"dark": {
"abyss": "#000201",
"midnight": "#020A06",
"navy": "#09150F",
"lapis": "#104D2A",
"lead": "#1D2C24",
"slate": "#2E3F36",
"pewter": "#6D8576",
"ash": "#90AC9B",
"bone": "#B5D5C1",
"halo": "#DCFFE8",
"hand": "#FB8F20",
"flare": "#FF4D4D",
"warn": "#FF9C8C",
"glow": "#33FF88",
"series": [
"#FF6FD8",
"#5AA9FF",
"#33FF88",
"#FFE04A",
"#B48CFF",
"#3FF2E0",
"#FF5E5E",
"#FF9A3D"
]
},
"light": {
"abyss": "#EFFAF1",
"midnight": "#D2F0D8",
"navy": "#C8E6CE",
"lapis": "#B1DAB9",
"lead": "#B2D3B8",
"slate": "#91B298",
"pewter": "#517359",
"ash": "#31543A",
"bone": "#1A3F26",
"halo": "#04200E",
"hand": "#18552B",
"flare": "#C62828",
"warn": "#A6420E",
"glow": "#218342",
"series": [
"#D143AE",
"#2C7DCF",
"#068F47",
"#917C04",
"#8F67D6",
"#088A7F",
"#E24246",
"#BB6602"
]
}
},
{
"id": "sodium",
"name": "Sodium",
"group": "pulse",
"blurb": "暖黑上的钠灯琥珀与冷青指针",
"dark": {
"abyss": "#020100",
"midnight": "#0E0802",
"navy": "#191208",
"lapis": "#50310A",
"lead": "#30281C",
"slate": "#433A2D",
"pewter": "#8A7F6E",
"ash": "#B3A794",
"bone": "#D8CBB6",
"halo": "#FFF1DA",
"hand": "#3FE0FF",
"flare": "#FF3B3B",
"warn": "#FF8F80",
"glow": "#FF9A1F",
"series": [
"#FF6FB5",
"#62A8FF",
"#8BE04E",
"#FFD03D",
"#C49BFF",
"#47E3C8",
"#FF5A4E",
"#FF9A1F"
]
},
"light": {
"abyss": "#FCF5E9",
"midnight": "#F6E2BF",
"navy": "#EDD9B6",
"lapis": "#EDCAA0",
"lead": "#DEC5A1",
"slate": "#BDA482",
"pewter": "#856847",
"ash": "#664827",
"bone": "#523311",
"halo": "#2A1600",
"hand": "#3F2EDC",
"flare": "#C0281C",
"warn": "#A8430A",
"glow": "#C46A00",
"series": [
"#D1448D",
"#367CCF",
"#488901",
"#937507",
"#8F67C6",
"#008B78",
"#E23D35",
"#B86124"
]
}
},
{
"id": "glacier",
"name": "Glacier",
"group": "pulse",
"blurb": "极地冰蓝冷光，配亮黄指针",
"dark": {
"abyss": "#020911",
"midnight": "#0A2233",
"navy": "#162D3E",
"lapis": "#2B596E",
"lead": "#2C4353",
"slate": "#3E5463",
"pewter": "#8396A1",
"ash": "#B0C1CA",
"bone": "#D3E3E9",
"halo": "#ECFBFF",
"hand": "#FFE14D",
"flare": "#FF4D6A",
"warn": "#FF9AAA",
"glow": "#7FE3FF",
"series": [
"#FF7AC6",
"#6FA8FF",
"#4FE39A",
"#FFD25C",
"#B79CFF",
"#5CE6F2",
"#FF6B6B",
"#FF9F4A"
]
},
"light": {
"abyss": "#EDF7FB",
"midnight": "#CCE9F4",
"navy": "#C2E0EB",
"lapis": "#ACD5E8",
"lead": "#ACCEDC",
"slate": "#8EADBC",
"pewter": "#517384",
"ash": "#305466",
"bone": "#194052",
"halo": "#04202E",
"hand": "#96461E",
"flare": "#C8203F",
"warn": "#A8401A",
"glow": "#0A86B8",
"series": [
"#CA4A97",
"#4279CC",
"#078A56",
"#977607",
"#866BC9",
"#06868F",
"#D8474B",
"#B96118"
]
}
},
{
"id": "aurora",
"name": "Aurora",
"group": "pulse",
"blurb": "暗水极光绿，配亮粉指针",
"dark": {
"abyss": "#010406",
"midnight": "#04161A",
"navy": "#0D2124",
"lapis": "#115447",
"lead": "#1C3737",
"slate": "#314A4A",
"pewter": "#6E8E87",
"ash": "#93B7AD",
"bone": "#B8E0D2",
"halo": "#EAFFF8",
"hand": "#FF4D99",
"flare": "#FF5A3C",
"warn": "#FFA08A",
"glow": "#2EF2B6",
"series": [
"#FF9A3D",
"#5EA8FF",
"#2EF2B6",
"#FFD84D",
"#B88CFF",
"#3CC8FF",
"#FF5E6E",
"#B6F24A"
]
},
"light": {
"abyss": "#ECFAF5",
"midnight": "#C9F0E4",
"navy": "#C1E6DB",
"lapis": "#CACCDA",
"lead": "#B5CECB",
"slate": "#94AEAA",
"pewter": "#5F6C70",
"ash": "#454C53",
"bone": "#34363F",
"halo": "#032019",
"hand": "#7B10D6",
"flare": "#C93A1A",
"warn": "#A8461A",
"glow": "#AF24AA",
"series": [
"#BB6602",
"#317CCF",
"#008C66",
"#937801",
"#9064D3",
"#0188AA",
"#DE3F54",
"#628904"
]
}
},
{
"id": "ultraviolet",
"name": "Ultraviolet",
"group": "pulse",
"blurb": "黑光紫底，配荧光青指针",
"dark": {
"abyss": "#010106",
"midnight": "#09041A",
"navy": "#140A2E",
"lapis": "#32205A",
"lead": "#292245",
"slate": "#3B364E",
"pewter": "#807B92",
"ash": "#A9A3B8",
"bone": "#CEC7DB",
"halo": "#F4EDFF",
"hand": "#2EF5D0",
"flare": "#FF4365",
"warn": "#FF97A8",
"glow": "#9B6BFF",
"series": [
"#FF6BD6",
"#6E9BFF",
"#5CF08A",
"#FFE04A",
"#C38BFF",
"#2EE6F5",
"#FF5C5C",
"#FFA040"
]
},
"light": {
"abyss": "#F6F3FE",
"midnight": "#E6DCFB",
"navy": "#DCD2F3",
"lapis": "#CABFF8",
"lead": "#C7BDE7",
"slate": "#A69CC9",
"pewter": "#695E96",
"ash": "#4A3E7A",
"bone": "#362767",
"halo": "#1A0B3D",
"hand": "#5F2AC7",
"flare": "#C81E4A",
"warn": "#A83A1E",
"glow": "#6A3FE0",
"series": [
"#CA37A6",
"#4972D2",
"#028940",
"#917C04",
"#945CCC",
"#09838C",
"#DB383E",
"#AF6406"
]
}
},
{
"id": "avionics",
"name": "Avionics",
"group": "pulse",
"blurb": "驾驶舱黑玻白线，品红标亮当前值",
"dark": {
"abyss": "#010101",
"midnight": "#050607",
"navy": "#101315",
"lapis": "#414547",
"lead": "#26292B",
"slate": "#37393B",
"pewter": "#7E8082",
"ash": "#A4A7A9",
"bone": "#CACDCF",
"halo": "#F7F9FA",
"hand": "#FF3FD8",
"flare": "#FF3030",
"warn": "#FFB300",
"glow": "#E8F0F5",
"series": [
"#FF8A3D",
"#4C9BFF",
"#34E26B",
"#FFDD00",
"#A97BFF",
"#2FD6FF",
"#FF4A4A",
"#D6FF3A"
]
},
"light": {
"abyss": "#F3F5ED",
"midnight": "#DCE2CB",
"navy": "#D1D7C1",
"lapis": "#B1B7A7",
"lead": "#B6BCAA",
"slate": "#94998B",
"pewter": "#585C55",
"ash": "#383B38",
"bone": "#1F2222",
"halo": "#050607",
"hand": "#900B8C",
"flare": "#D01818",
"warn": "#9A5A00",
"glow": "#1C2126",
"series": [
"#BE5A04",
"#2475D6",
"#018637",
"#917C00",
"#8B5BDC",
"#077F9A",
"#E22831",
"#B0108A"
]
}
},
{
"id": "blueprint",
"name": "Blueprint",
"group": "pulse",
"blurb": "晒图蓝底白线，配黄色指针",
"dark": {
"abyss": "#061C40",
"midnight": "#0B2C5C",
"navy": "#123A73",
"lapis": "#325D8E",
"lead": "#2C5084",
"slate": "#435E85",
"pewter": "#8598B4",
"ash": "#B5C2D5",
"bone": "#D8E1ED",
"halo": "#F4F9FF",
"hand": "#FFD43B",
"flare": "#FF6B5B",
"warn": "#FFAA9C",
"glow": "#8FD0FF",
"series": [
"#FF8FD0",
"#8CC4FF",
"#6CF0A0",
"#FFB347",
"#CDA8FF",
"#5CE8F0",
"#FF7A70",
"#D8F25A"
]
},
"light": {
"abyss": "#EEF4FC",
"midnight": "#CFE0F7",
"navy": "#C6D8F1",
"lapis": "#AFCAF2",
"lead": "#B1C7E7",
"slate": "#93ABCE",
"pewter": "#4A5F86",
"ash": "#3B5C8F",
"bone": "#22457D",
"halo": "#0B2C5C",
"hand": "#810754",
"flare": "#C8102E",
"warn": "#A33A12",
"glow": "#2E6FD8",
"series": [
"#BA5191",
"#4479B0",
"#05884B",
"#A36A06",
"#7A48C0",
"#07848A",
"#CD4D47",
"#728206"
]
}
},
{
"id": "monokai",
"name": "Monokai",
"group": "classic",
"blurb": "橄榄黑底、粉色强调与青柠指针",
"dark": {
"abyss": "#1D1E19",
"midnight": "#272822",
"navy": "#34352C",
"lapis": "#3E5C5D",
"lead": "#424841",
"slate": "#525751",
"pewter": "#89938F",
"ash": "#B0BDBB",
"bone": "#CCDCDB",
"halo": "#F8F8F2",
"hand": "#A6E22E",
"flare": "#F92672",
"warn": "#FD971F",
"glow": "#66D9EF",
"series": [
"#FD971F",
"#6E8BFF",
"#A6E22E",
"#E6DB74",
"#AE81FF",
"#66D9EF",
"#F92672",
"#FF7EE0"
]
},
"light": {
"abyss": "#FCF7F2",
"midnight": "#F6E9DB",
"navy": "#ECE0D3",
"lapis": "#CED3C9",
"lead": "#D4CDC3",
"slate": "#B5AEA8",
"pewter": "#777476",
"ash": "#55545B",
"bone": "#3F4049",
"halo": "#2C232E",
"hand": "#6D27B8",
"flare": "#CE4770",
"warn": "#C04A20",
"glow": "#207D82",
"series": [
"#D4572B",
"#2473B6",
"#218871",
"#B16803",
"#6A3FD0",
"#1689A5",
"#CE4770",
"#A0369E"
]
}
},
{
"id": "solarized",
"name": "Solarized",
"group": "classic",
"blurb": "精准十六色体系：青黑与米白",
"dark": {
"abyss": "#00212B",
"midnight": "#002B36",
"navy": "#073642",
"lapis": "#0B4452",
"lead": "#073642",
"slate": "#34535B",
"pewter": "#7A8F95",
"ash": "#93A1A1",
"bone": "#C3CCC6",
"halo": "#EEE8D5",
"hand": "#C2951F",
"flare": "#E73E39",
"warn": "#CB4B16",
"glow": "#268BD2",
"series": [
"#DA3D88",
"#268BD2",
"#859900",
"#B58900",
"#7B80E0",
"#2AA198",
"#E8413E",
"#F07A2A"
]
},
"light": {
"abyss": "#FFFBEE",
"midnight": "#FDF6E3",
"navy": "#EEE8D5",
"lapis": "#E4DCC2",
"lead": "#EEE8D5",
"slate": "#C9C1A8",
"pewter": "#5F747C",
"ash": "#4A5F66",
"bone": "#073642",
"halo": "#002B36",
"hand": "#4626FA",
"flare": "#C42B28",
"warn": "#A83C10",
"glow": "#1F74B0",
"series": [
"#C02A74",
"#1F78BD",
"#4F8A00",
"#946800",
"#6A4FD0",
"#1A7F77",
"#C42B28",
"#D65D01"
]
}
},
{
"id": "gruvbox",
"name": "Gruvbox",
"group": "classic",
"blurb": "复古暖土色调，配金色指针",
"dark": {
"abyss": "#1D2021",
"midnight": "#282828",
"navy": "#3C3836",
"lapis": "#504945",
"lead": "#3C3836",
"slate": "#665C54",
"pewter": "#A89984",
"ash": "#BDAE93",
"bone": "#EBDBB2",
"halo": "#FBF1C7",
"hand": "#FABD2F",
"flare": "#FB4934",
"warn": "#FE8019",
"glow": "#FE8019",
"series": [
"#FE8019",
"#6CA8D8",
"#B8BB26",
"#FABD2F",
"#E37CA6",
"#6FCF9A",
"#FB4934",
"#A98BF0"
]
},
"light": {
"abyss": "#F9F5D7",
"midnight": "#FBF1C7",
"navy": "#EBDBB2",
"lapis": "#D5C4A1",
"lead": "#EBDBB2",
"slate": "#BDAE93",
"pewter": "#6F6359",
"ash": "#504945",
"bone": "#3C3836",
"halo": "#282828",
"hand": "#1F6836",
"flare": "#9D0006",
"warn": "#AF3A03",
"glow": "#B57614",
"series": [
"#CE5703",
"#076678",
"#5E7A0E",
"#9A6510",
"#8F3F71",
"#00806E",
"#B8140A",
"#6A48B0"
]
}
},
{
"id": "dracula",
"name": "Dracula",
"group": "classic",
"blurb": "吸血鬼紫配霓虹粉、绿与青色",
"dark": {
"abyss": "#191A21",
"midnight": "#282A36",
"navy": "#343746",
"lapis": "#44475A",
"lead": "#343746",
"slate": "#565A73",
"pewter": "#8D96C2",
"ash": "#C5C8D6",
"bone": "#E6E6DF",
"halo": "#F8F8F2",
"hand": "#FF79C6",
"flare": "#FF5555",
"warn": "#FFB86C",
"glow": "#BD93F9",
"series": [
"#FFB86C",
"#7B8CFF",
"#50FA7B",
"#F1FA8C",
"#BD93F9",
"#8BE9FD",
"#FF5555",
"#FF79C6"
]
},
"light": {
"abyss": "#FFFEF7",
"midnight": "#FFFBEB",
"navy": "#F5F0DC",
"lapis": "#E9E3CC",
"lead": "#E9E3CC",
"slate": "#C6BFA4",
"pewter": "#6C664B",
"ash": "#4D4838",
"bone": "#2C2A22",
"halo": "#1F1F1F",
"hand": "#982254",
"flare": "#CB3A2A",
"warn": "#A34D14",
"glow": "#812FF1",
"series": [
"#D9600A",
"#2F6AD6",
"#14710A",
"#7A6A00",
"#7A3FD0",
"#036A96",
"#C8302A",
"#A3144D"
]
}
},
{
"id": "one",
"name": "One",
"group": "classic",
"blurb": "均衡深浅灰蓝，配紫色指针",
"dark": {
"abyss": "#1E2127",
"midnight": "#282C34",
"navy": "#2C313A",
"lapis": "#3E4451",
"lead": "#2C313A",
"slate": "#4B5263",
"pewter": "#8A909C",
"ash": "#A5ADBA",
"bone": "#BEC4CF",
"halo": "#DCDFE4",
"hand": "#CD76F7",
"flare": "#E06C75",
"warn": "#D19A66",
"glow": "#98C379",
"series": [
"#F286C4",
"#61AFEF",
"#98C379",
"#E5C07B",
"#C678DD",
"#56B6C2",
"#E86671",
"#E09A5A"
]
},
"light": {
"abyss": "#FFFFFF",
"midnight": "#FAFAFA",
"navy": "#F0F0F1",
"lapis": "#E5E5E6",
"lead": "#E5E5E6",
"slate": "#C8C8CA",
"pewter": "#696C77",
"ash": "#4F525E",
"bone": "#383A42",
"halo": "#232428",
"hand": "#8B2286",
"flare": "#D13F31",
"warn": "#986801",
"glow": "#F76A71",
"series": [
"#CA1243",
"#4078F2",
"#479846",
"#B57C08",
"#A626A4",
"#0184BC",
"#E45649",
"#2E8A6E"
]
}
},
{
"id": "nord",
"name": "Nord",
"group": "classic",
"blurb": "极地霜蓝与极光色点缀",
"dark": {
"abyss": "#242933",
"midnight": "#2E3440",
"navy": "#3B4252",
"lapis": "#434C5E",
"lead": "#3B4252",
"slate": "#4C566A",
"pewter": "#939CB0",
"ash": "#C0C8D6",
"bone": "#D8DEE9",
"halo": "#ECEFF4",
"hand": "#4FD0F2",
"flare": "#D3737C",
"warn": "#D08770",
"glow": "#88C0D0",
"series": [
"#E8875F",
"#7FA6E8",
"#A6CF7E",
"#F2CC6B",
"#C779E8",
"#5FCDEA",
"#E46571",
"#5FD1A8"
]
},
"light": {
"abyss": "#F1F3F7",
"midnight": "#D8DEE9",
"navy": "#D0D6E1",
"lapis": "#B6CAD6",
"lead": "#BCC6D1",
"slate": "#A1ABB7",
"pewter": "#56607A",
"ash": "#434C5E",
"bone": "#3B4252",
"halo": "#2E3440",
"hand": "#5A1E98",
"flare": "#B0434D",
"warn": "#A4542F",
"glow": "#207B8E",
"series": [
"#C4531A",
"#3F6FB8",
"#488429",
"#8C6A10",
"#9A4C8E",
"#1F7E86",
"#B8323F",
"#7A5AC8"
]
}
},
{
"id": "github",
"name": "GitHub",
"group": "classic",
"blurb": "经典浅白层次，配深蓝指针",
"dark": {
"abyss": "#010409",
"midnight": "#0D1117",
"navy": "#161B22",
"lapis": "#21262D",
"lead": "#21262D",
"slate": "#30363D",
"pewter": "#8B949E",
"ash": "#B1BAC4",
"bone": "#C9D1D9",
"halo": "#F0F6FC",
"hand": "#4493F8",
"flare": "#F85149",
"warn": "#DB6D28",
"glow": "#3FB950",
"series": [
"#F778BA",
"#4493F8",
"#3FB950",
"#D29922",
"#A371F7",
"#39C5CF",
"#F85149",
"#DB6D28"
]
},
"light": {
"abyss": "#FFFFFF",
"midnight": "#FFFFFF",
"navy": "#F6F8FA",
"lapis": "#EAEEF2",
"lead": "#EAEEF2",
"slate": "#D0D7DE",
"pewter": "#6E7781",
"ash": "#59636E",
"bone": "#1F2328",
"halo": "#010409",
"hand": "#0969DA",
"flare": "#D1242F",
"warn": "#BC4C00",
"glow": "#20842E",
"series": [
"#BF3989",
"#0969DA",
"#1A7F37",
"#9A6700",
"#8250DF",
"#1B7C83",
"#D1242F",
"#BC4C00"
]
}
},
{
"id": "material",
"name": "Material",
"group": "classic",
"blurb": "蓝灰昼夜层次，配天空蓝指针",
"dark": {
"abyss": "#1E272C",
"midnight": "#263238",
"navy": "#2E3C43",
"lapis": "#65604C",
"lead": "#434E51",
"slate": "#556061",
"pewter": "#8D9691",
"ash": "#BAC1B7",
"bone": "#D9DED1",
"halo": "#EEFFFF",
"hand": "#82AAFF",
"flare": "#FF5370",
"warn": "#F78C6C",
"glow": "#FFCB6B",
"series": [
"#F78C6C",
"#82AAFF",
"#C3E88D",
"#FFCB6B",
"#C792EA",
"#89DDFF",
"#FF5370",
"#FF79C6"
]
},
"light": {
"abyss": "#F5F7F8",
"midnight": "#E3E8EB",
"navy": "#DADFE1",
"lapis": "#D1CEC3",
"lead": "#C9CBC9",
"slate": "#AAABAA",
"pewter": "#72706B",
"ash": "#535049",
"bone": "#403C33",
"halo": "#212121",
"hand": "#6F5307",
"flare": "#E53935",
"warn": "#C2501A",
"glow": "#89691C",
"series": [
"#C2185B",
"#3A6FC4",
"#5B871A",
"#937907",
"#7C4DFF",
"#148A92",
"#D32F2F",
"#CD5700"
]
}
},
{
"id": "night-owl",
"name": "Night Owl",
"group": "classic",
"blurb": "夜空深蓝，配海沫绿指针",
"dark": {
"abyss": "#010E1A",
"midnight": "#011627",
"navy": "#0B2942",
"lapis": "#254065",
"lead": "#1E3A56",
"slate": "#304458",
"pewter": "#77899E",
"ash": "#A0B0C6",
"bone": "#BFCDE4",
"halo": "#E8EEF7",
"hand": "#4FE3C4",
"flare": "#EF5350",
"warn": "#F78C6C",
"glow": "#82AAFF",
"series": [
"#F78C6C",
"#82AAFF",
"#ADDB67",
"#FFCB6B",
"#C792EA",
"#4FC3F7",
"#FF5874",
"#FF7AC6"
]
},
"light": {
"abyss": "#FEFEFE",
"midnight": "#FBFBFB",
"navy": "#F1F0F3",
"lapis": "#E2D6FC",
"lead": "#DCD8E7",
"slate": "#BAB7C6",
"pewter": "#736C8A",
"ash": "#554C70",
"bone": "#41375E",
"halo": "#232233",
"hand": "#0B7252",
"flare": "#DE3D3B",
"warn": "#B4520A",
"glow": "#8B29EA",
"series": [
"#AA0982",
"#4876D6",
"#3F8F1F",
"#A88307",
"#994CC3",
"#0C969B",
"#DE3D3B",
"#C93F7F"
]
}
},
{
"id": "tokyo-night",
"name": "Tokyo Night",
"group": "modern",
"blurb": "霓虹夜色：靛蓝与电光蓝",
"dark": {
"abyss": "#16161E",
"midnight": "#1A1B26",
"navy": "#24283B",
"lapis": "#3D59A1",
"lead": "#292E42",
"slate": "#414868",
"pewter": "#7982AA",
"ash": "#A9B1D6",
"bone": "#C0CAF5",
"halo": "#DCE3FF",
"hand": "#7DCFFF",
"flare": "#F7768E",
"warn": "#FF9E64",
"glow": "#7AA2F7",
"series": [
"#FF8A50",
"#7AA2F7",
"#9ECE6A",
"#E8C35A",
"#BB9AF7",
"#7DCFFF",
"#F7768E",
"#FF007C"
]
},
"light": {
"abyss": "#F2F3F6",
"midnight": "#E1E2E7",
"navy": "#D0D5E3",
"lapis": "#B7C1E3",
"lead": "#C4C8DA",
"slate": "#A1A6C5",
"pewter": "#59639A",
"ash": "#3F4C8C",
"bone": "#2E4A9E",
"halo": "#1C2A66",
"hand": "#0F35E6",
"flare": "#D41A52",
"warn": "#9A5000",
"glow": "#2A5CF1",
"series": [
"#B15C00",
"#2374DF",
"#33802A",
"#7F6F00",
"#9551EE",
"#007197",
"#E60F5A",
"#08866E"
]
}
},
{
"id": "catppuccin",
"name": "Catppuccin",
"group": "modern",
"blurb": "柔和摩卡粉彩，配藕粉紫指针",
"dark": {
"abyss": "#11111B",
"midnight": "#1E1E2E",
"navy": "#313244",
"lapis": "#45475A",
"lead": "#313244",
"slate": "#585B70",
"pewter": "#8E93AE",
"ash": "#BAC2DE",
"bone": "#CDD6F4",
"halo": "#E6EBFF",
"hand": "#CBA6F7",
"flare": "#F38BA8",
"warn": "#FAB387",
"glow": "#F5A3DD",
"series": [
"#FAB387",
"#89B4FA",
"#8FDF89",
"#F9D776",
"#CBA6F7",
"#74D6E8",
"#F38BA8",
"#F07CF0"
]
},
"light": {
"abyss": "#FAFBFC",
"midnight": "#EFF1F5",
"navy": "#E6E9EF",
"lapis": "#CCD0DA",
"lead": "#DCE0E8",
"slate": "#ACB0BE",
"pewter": "#626579",
"ash": "#4C4F69",
"bone": "#3C3F57",
"halo": "#232634",
"hand": "#8535EB",
"flare": "#D20F39",
"warn": "#C64A00",
"glow": "#F751CB",
"series": [
"#E25703",
"#1E66F5",
"#36971F",
"#B87206",
"#8839EF",
"#179299",
"#D20F39",
"#CB5AAE"
]
}
},
{
"id": "rose-pine",
"name": "Rosé Pine",
"group": "modern",
"blurb": "松绿底色与玫瑰暖粉点缀",
"dark": {
"abyss": "#12101B",
"midnight": "#191724",
"navy": "#1F1D2E",
"lapis": "#26233A",
"lead": "#26233A",
"slate": "#403D52",
"pewter": "#908CAA",
"ash": "#BEBAD6",
"bone": "#D4D1EA",
"halo": "#E0DEF4",
"hand": "#FDC585",
"flare": "#EB6F92",
"warn": "#F6C177",
"glow": "#F6C177",
"series": [
"#F0956A",
"#5FA8D8",
"#6FCB9F",
"#F6C177",
"#B98CF5",
"#6FD2E8",
"#EB6F92",
"#E89FE0"
]
},
"light": {
"abyss": "#FFFAF3",
"midnight": "#FAF4ED",
"navy": "#F2E9E1",
"lapis": "#DFDAD9",
"lead": "#F2E9E1",
"slate": "#CECACD",
"pewter": "#6E6A8A",
"ash": "#575279",
"bone": "#45406A",
"halo": "#2F2A52",
"hand": "#047094",
"flare": "#B4637A",
"warn": "#B9701A",
"glow": "#CE912C",
"series": [
"#D2602A",
"#2A5FB8",
"#3E8A60",
"#8F6A00",
"#7A48C0",
"#00808C",
"#B4335A",
"#A04898"
]
}
},
{
"id": "kanagawa",
"name": "Kanagawa",
"group": "modern",
"blurb": "浮世绘墨浪：墨黑、米白与橙色",
"dark": {
"abyss": "#16161D",
"midnight": "#1F1F28",
"navy": "#2A2A37",
"lapis": "#3B4F46",
"lead": "#383B43",
"slate": "#474949",
"pewter": "#787C70",
"ash": "#9CA28C",
"bone": "#B9C0A2",
"halo": "#DCD7BA",
"hand": "#FF8F3A",
"flare": "#E82424",
"warn": "#FF5D62",
"glow": "#7AC48A",
"series": [
"#E8799E",
"#7E9CD8",
"#98BB6C",
"#EEC572",
"#A383D8",
"#5FC6E6",
"#F0605A",
"#FFA066"
]
},
"light": {
"abyss": "#FAF8E8",
"midnight": "#F2ECBC",
"navy": "#E8E2B6",
"lapis": "#CFD1B8",
"lead": "#D1CDAC",
"slate": "#AFAD94",
"pewter": "#6D6E6B",
"ash": "#4C4F55",
"bone": "#363A46",
"halo": "#1F1F28",
"hand": "#88511E",
"flare": "#C84053",
"warn": "#B0422A",
"glow": "#4D699B",
"series": [
"#B8406E",
"#3D63B0",
"#5A8A30",
"#857000",
"#6A48B0",
"#1F7F86",
"#C83D29",
"#C16605"
]
}
},
{
"id": "ayu",
"name": "Ayu",
"group": "modern",
"blurb": "简洁明亮深黑蓝，配金盏橙指针",
"dark": {
"abyss": "#07090D",
"midnight": "#0B0E14",
"navy": "#131721",
"lapis": "#1E3E4F",
"lead": "#212934",
"slate": "#363B3F",
"pewter": "#798282",
"ash": "#9DA8A5",
"bone": "#B9C6C0",
"halo": "#E6E1CF",
"hand": "#E6B450",
"flare": "#F26D78",
"warn": "#FF8F40",
"glow": "#39BAE6",
"series": [
"#FF8F40",
"#59C2FF",
"#AAD94C",
"#FFB454",
"#D2A6FF",
"#6FE0C0",
"#F07178",
"#FF7FD0"
]
},
"light": {
"abyss": "#FEFEFE",
"midnight": "#FCFCFC",
"navy": "#F2F3F4",
"lapis": "#D9ECF7",
"lead": "#DBE2E6",
"slate": "#BAC1C5",
"pewter": "#7A8890",
"ash": "#566671",
"bone": "#3F525D",
"halo": "#2B3036",
"hand": "#A75604",
"flare": "#C8243A",
"warn": "#C2541A",
"glow": "#31ACDD",
"series": [
"#D76D10",
"#2991D9",
"#6F9504",
"#AF8307",
"#A077C9",
"#1C9C78",
"#DE6162",
"#DC50C5"
]
}
},
{
"id": "synthwave",
"name": "Synthwave '84",
"group": "modern",
"blurb": "复古霓虹紫暮色，配粉光与青指针",
"dark": {
"abyss": "#160F1E",
"midnight": "#28193A",
"navy": "#2C2140",
"lapis": "#66376A",
"lead": "#423855",
"slate": "#594E69",
"pewter": "#948DA0",
"ash": "#BDB8C4",
"bone": "#E4E3E8",
"halo": "#FFFFFF",
"hand": "#36F9F6",
"flare": "#FE4450",
"warn": "#FF8B39",
"glow": "#FF7EDB",
"series": [
"#FF8B39",
"#6E8CFF",
"#72F1B8",
"#FEDE5D",
"#C36BFF",
"#36F9F6",
"#FE4450",
"#FF7EDB"
]
},
"light": {
"abyss": "#FCF2FA",
"midnight": "#F7DAF1",
"navy": "#EED1E8",
"lapis": "#F0B9DD",
"lead": "#DFBBD6",
"slate": "#BC9DB8",
"pewter": "#826380",
"ash": "#624361",
"bone": "#4E2F4D",
"halo": "#241B2F",
"hand": "#046484",
"flare": "#D01E3C",
"warn": "#B4461A",
"glow": "#C2188E",
"series": [
"#C15E02",
"#5570E0",
"#038A5E",
"#957D02",
"#A64DE0",
"#0A848F",
"#E82A3E",
"#C447A4"
]
}
},
{
"id": "horizon",
"name": "Horizon",
"group": "modern",
"blurb": "暖色黄昏：炭灰、玫粉与杏橙",
"dark": {
"abyss": "#16161C",
"midnight": "#1C1E26",
"navy": "#232530",
"lapis": "#59323F",
"lead": "#39333E",
"slate": "#4F484F",
"pewter": "#948085",
"ash": "#C1A4A8",
"bone": "#E4C1C3",
"halo": "#FDF0ED",
"hand": "#25B0BC",
"flare": "#F43E5C",
"warn": "#FAB795",
"glow": "#E95378",
"series": [
"#F09483",
"#4F8FE8",
"#29D398",
"#FFC46B",
"#B877DB",
"#26BBD9",
"#E95678",
"#E966BA"
]
},
"light": {
"abyss": "#FEF5F4",
"midnight": "#FBE3DF",
"navy": "#F1D9D6",
"lapis": "#F5C1BD",
"lead": "#E1C3C1",
"slate": "#BDA4A5",
"pewter": "#7E666A",
"ash": "#5F474D",
"bone": "#49333A",
"halo": "#1C1E26",
"hand": "#AD2575",
"flare": "#DA103F",
"warn": "#B8481A",
"glow": "#C6243F",
"series": [
"#D55100",
"#2F66C8",
"#078C5F",
"#9E7607",
"#8A31B9",
"#1D8991",
"#DA103F",
"#CE4792"
]
}
},
{
"id": "oxocarbon",
"name": "Oxocarbon",
"group": "modern",
"blurb": "碳灰层次，配绿色指针与干净蓝",
"dark": {
"abyss": "#0B0B0B",
"midnight": "#161616",
"navy": "#262626",
"lapis": "#583643",
"lead": "#3C3638",
"slate": "#484346",
"pewter": "#94878E",
"ash": "#C0AEB7",
"bone": "#E1CBD6",
"halo": "#F2F4F8",
"hand": "#42BE65",
"flare": "#FA4D56",
"warn": "#FF8389",
"glow": "#FF7EB6",
"series": [
"#FF832B",
"#78A9FF",
"#42BE65",
"#F1C21B",
"#BE95FF",
"#3DDBD9",
"#FA4D56",
"#EE5396"
]
},
"light": {
"abyss": "#FBFBFB",
"midnight": "#F4F4F4",
"navy": "#F4F4F4",
"lapis": "#EECEDC",
"lead": "#E3D9DD",
"slate": "#B6ADB1",
"pewter": "#796970",
"ash": "#5B4850",
"bone": "#422D37",
"halo": "#161616",
"hand": "#D1098A",
"flare": "#A2191F",
"warn": "#B3410E",
"glow": "#BD237F",
"series": [
"#BA4E00",
"#0F62FE",
"#198038",
"#8E6A00",
"#8A3FFC",
"#007D79",
"#DA1E28",
"#9F1853"
]
}
},
{
"id": "flexoki",
"name": "Flexoki",
"group": "modern",
"blurb": "纸感墨色对比，配暖调墨水色",
"dark": {
"abyss": "#080707",
"midnight": "#100F0F",
"navy": "#1C1B1A",
"lapis": "#332F43",
"lead": "#2C2A2D",
"slate": "#3C3A3B",
"pewter": "#7E7C7F",
"ash": "#A4A2A5",
"bone": "#C1BEC2",
"halo": "#E6E4D9",
"hand": "#D17F1A",
"flare": "#D14D41",
"warn": "#E98A7F",
"glow": "#8B7EC8",
"series": [
"#CE5D97",
"#4385BE",
"#879A39",
"#D0A215",
"#8B7EC8",
"#3AA99F",
"#D14D41",
"#DA702C"
]
},
"light": {
"abyss": "#F8F7F1",
"midnight": "#ECE8D8",
"navy": "#F2F0E5",
"lapis": "#CECBE2",
"lead": "#D9D7D9",
"slate": "#A7A4A3",
"pewter": "#676671",
"ash": "#464455",
"bone": "#2E2C41",
"halo": "#100F0F",
"hand": "#0364C2",
"flare": "#AF3029",
"warn": "#A0432A",
"glow": "#6A44F1",
"series": [
"#A02F6F",
"#205EA6",
"#66800B",
"#A67D01",
"#5E409D",
"#24837B",
"#AF3029",
"#BC5215"
]
}
}
]
)

export const DEFAULT_THEME = "halo"
export const DEFAULT_MODE: Mode = "dark"
export const STORAGE_KEY = "pulse-theme"
export const THEME_EVENT = "pulse-theme"

export const themeById = (id: string): Theme => THEMES.find(t => t.id === id) ?? THEMES[0]

export function readChoice(raw: string | null): {theme: string; mode: Mode} {
  try {
    const value = raw ? JSON.parse(raw) : null
    const theme = value && typeof value.theme === "string" && THEMES.some(t => t.id === value.theme) ? value.theme : DEFAULT_THEME
    const mode: Mode = value && (value.mode === "light" || value.mode === "dark") ? value.mode : DEFAULT_MODE
    return {theme, mode}
  } catch {
    return {theme: DEFAULT_THEME, mode: DEFAULT_MODE}
  }
}

function writeRoot(theme: string, mode: Mode) {
  const el = document.documentElement
  el.dataset.theme = theme
  el.dataset.mode = mode
  el.classList.toggle("dark", mode === "dark")
  el.style.colorScheme = mode
}

export function applyChoice(theme: string, mode: Mode): void {
  const nextTheme = themeById(theme).id
  const nextMode: Mode = mode === "light" ? "light" : "dark"
  writeRoot(nextTheme, nextMode)
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify({theme: nextTheme, mode: nextMode})) } catch { /* private mode: keep for this page */ }
  window.dispatchEvent(new CustomEvent(THEME_EVENT, {detail: {theme: nextTheme, mode: nextMode}}))
}

export function initTheme(): {theme: string; mode: Mode} {
  let raw: string | null = null
  try { raw = localStorage.getItem(STORAGE_KEY) } catch { /* storage blocked */ }
  const choice = readChoice(raw)
  writeRoot(choice.theme, choice.mode)
  return choice
}

if (typeof document !== "undefined") initTheme()

export function withAlpha(color: string, alpha: number): string {
  const pct = Math.round(Math.max(0, Math.min(1, alpha)) * 1000) / 10
  return `color-mix(in srgb, ${color} ${pct}%, transparent)`
}

export type RootSnapshot = {theme: string | undefined; mode: string | undefined; dark: boolean; colorScheme: string}
export function snapshotRoot(): RootSnapshot {
  const el = document.documentElement
  return {theme: el.dataset.theme, mode: el.dataset.mode, dark: el.classList.contains("dark"), colorScheme: el.style.colorScheme}
}
let previewTimer: ReturnType<typeof setTimeout> | null = null
function announcePreview(theme: string | undefined, mode: string | undefined) {
  if (previewTimer) clearTimeout(previewTimer)
  previewTimer = setTimeout(() => {
    previewTimer = null
    window.dispatchEvent(new CustomEvent(THEME_EVENT, {detail: {theme, mode}}))
  }, 140)
}
export function previewChoice(theme: string, mode: Mode) {
  const next = themeById(theme).id
  if (document.documentElement.dataset.theme === next && document.documentElement.dataset.mode === mode) return
  writeRoot(next, mode)
  announcePreview(next, mode)
}
export function restoreRoot(snapshot: RootSnapshot) {
  const el = document.documentElement
  if (el.dataset.theme === snapshot.theme && el.dataset.mode === snapshot.mode && el.classList.contains("dark") === snapshot.dark && el.style.colorScheme === snapshot.colorScheme) return
  if (snapshot.theme === undefined) delete el.dataset.theme; else el.dataset.theme = snapshot.theme
  if (snapshot.mode === undefined) delete el.dataset.mode; else el.dataset.mode = snapshot.mode
  el.classList.toggle("dark", snapshot.dark)
  el.style.colorScheme = snapshot.colorScheme
  announcePreview(snapshot.theme, snapshot.mode)
}
export function cancelPreviewAnnouncement() {
  if (previewTimer) clearTimeout(previewTimer)
  previewTimer = null
}

export function balancedColumns(count: number, maxCols: number): number {
  const room = Math.max(1, Math.floor(maxCols))
  if (count <= 0) return room
  return Math.ceil(count / Math.ceil(count / room))
}
export function lastRowSpan(count: number, cols: number): number {
  const rest = count % cols
  return rest > 0 && cols % rest === 0 ? cols / rest : 1
}
export type Box = {x: number; y: number; w: number; h: number}
export type Step = "left" | "right" | "up" | "down" | "home" | "end"
export function stepInGrid(boxes: readonly Box[], from: number, step: Step): number {
  const n = boxes.length
  if (n === 0) return -1
  const at = Math.min(Math.max(from, 0), n - 1)
  if (step === "home") return 0
  if (step === "end") return n - 1
  if (step === "left") return Math.max(0, at - 1)
  if (step === "right") return Math.min(n - 1, at + 1)
  const cur = boxes[at]
  const cy = cur.y + cur.h / 2
  const cx = cur.x + cur.w / 2
  const down = step === "down"
  const others = boxes.map((b, i) => ({i, cy: b.y + b.h / 2, cx: b.x + b.w / 2}))
    .filter(b => down ? b.cy > cy + cur.h / 2 : b.cy < cy - cur.h / 2)
  if (!others.length) return at
  const rowY = down ? Math.min(...others.map(b => b.cy)) : Math.max(...others.map(b => b.cy))
  const row = others.filter(b => Math.abs(b.cy - rowY) < cur.h / 2)
  row.sort((a, b) => Math.abs(a.cx - cx) - Math.abs(b.cx - cx) || a.i - b.i)
  return row[0].i
}

type Choice = {theme: string; mode: Mode}
type Place = {top: number; left: number; width: number; maxHeight: number}

const KEYS: Record<string, Step> = {ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down", Home: "home", End: "end"}

function ThemeCard({theme, mode, selected, previewed, focusable, onPick, onPreview}: {
  theme: Theme; mode: Mode; selected: boolean; previewed: boolean; focusable: boolean
  onPick: () => void; onPreview: () => void
}) {
  const p = theme[mode]
  const h = 126
  const horizon = 94
  return (
    <div
      role="option"
      aria-selected={selected}
      tabIndex={focusable ? 0 : -1}
      data-theme-card={theme.id}
      title={`${theme.name} · ${theme.blurb}`}
      onClick={onPick}
      onPointerEnter={e => {if (e.pointerType === "mouse") onPreview()}}
      onFocus={onPreview}
      onKeyDown={e => {if (e.key === "Enter" || e.key === " ") {e.preventDefault(); onPick()}}}
      className={
        "group relative block w-full cursor-pointer select-none rounded-[10px] outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--halo)] " +
        (selected ? "ring-2 ring-[color:var(--hand)]" : previewed ? "ring-2 ring-[color:var(--halo)]" : "")
      }
    >
      <div className="relative overflow-hidden rounded-[10px]" style={{
        height: h,
        background: `linear-gradient(180deg, ${p.midnight} 0%, ${p.abyss} 100%)`,
        border: `1px solid ${p.slate}`,
        boxShadow: `inset 0 1px 0 ${withAlpha(p.glow, 0.35)}`,
      }}>
        <div aria-hidden className="absolute inset-x-0" style={{top: horizon, height: 1, background: `linear-gradient(90deg, transparent, ${p.glow} 16%, ${p.glow} 84%, transparent)`}} />
        <div aria-hidden className="absolute inset-x-0 overflow-hidden" style={{top: horizon + 1, bottom: 5}}>
          <div className="absolute left-[-50%] right-[-50%] top-0 bottom-[-40%] origin-top" style={{
            transform: "perspective(70px) rotateX(52deg)",
            backgroundImage: `linear-gradient(90deg, ${withAlpha(p.glow, 0.2)} 1px, transparent 1px), linear-gradient(0deg, ${withAlpha(p.glow, 0.16)} 1px, transparent 1px)`,
            backgroundSize: "14px 100%, 100% 9px",
          }} />
        </div>
        <div className="absolute left-2 right-2 top-2 rounded-[6px] px-2.5" style={{
          paddingTop: 8, paddingBottom: 8,
          background: withAlpha(p.navy, 0.94), border: `1px solid ${withAlpha(p.slate, 0.8)}`,
          boxShadow: `inset 0 1px 0 ${withAlpha(p.glow, 0.4)}`,
        }}>
          <div className="font-semibold text-[14px] leading-[18px] truncate" style={{color: p.halo}}>{theme.name}</div>
          <div className="text-[11px] leading-[14px] line-clamp-2 h-[28px] mt-0.5" style={{color: p.ash}}>{theme.blurb}</div>
          <div className="flex items-center gap-1.5" style={{marginTop: 7}}>
            <span className="relative block h-[3px] flex-1 rounded-full overflow-hidden" style={{background: p.lead}}>
              <span className="absolute inset-y-0 left-0 w-[62%] rounded-full" style={{background: p.hand}} />
            </span>
            <span className="block w-[5px] h-[5px] rounded-full" style={{background: p.flare}} />
          </div>
        </div>
        <div aria-hidden className="absolute inset-x-0 bottom-0 flex h-[5px]">
          {p.series.map((c, i) => <span key={i} className="flex-1" style={{background: c}} />)}
        </div>
        {selected && (
          <span aria-hidden className="absolute right-1.5 flex items-center justify-center w-[18px] h-[18px] rounded-full"
            style={{bottom: 12, background: p.hand, color: p.abyss}}>
            <Check className="w-3 h-3" strokeWidth={3} />
          </span>
        )}
      </div>
    </div>
  )
}

function ThemeGallery({current, previewing, mode, onPick, onPreview, onMode}: {
  current: string; previewing: string | null; mode: Mode
  onPick: (id: string) => void; onPreview: (id: string) => void; onMode: (mode: Mode) => void
}) {
  const list = useRef<HTMLDivElement>(null)
  const sections = THEME_GROUPS.map(g => ({...g, items: THEMES.filter(t => t.group === g.id)})).filter(s => s.items.length)
  const flat = sections.flatMap(s => s.items.map(t => t.id))
  const [focusId, setFocusId] = useState(current)
  const currentName = themeById(current).name
  const previewName = previewing && previewing !== current ? themeById(previewing).name : null

  const onKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = KEYS[e.key]
    if (!step || !list.current) return
    const cards = [...list.current.querySelectorAll<HTMLElement>("[data-theme-card]")]
    const from = cards.findIndex(c => c === document.activeElement)
    const boxes = cards.map(c => {const r = c.getBoundingClientRect(); return {x: r.left, y: r.top, w: r.width, h: r.height}})
    const to = stepInGrid(boxes, from < 0 ? Math.max(0, flat.indexOf(focusId)) : from, step)
    if (to < 0) return
    e.preventDefault()
    const el = cards[to]
    const id = el.dataset.themeCard || focusId
    setFocusId(id)
    onPreview(id)
    el.focus({preventScroll: true})
    el.scrollIntoView({block: "nearest"})
  }

  return (
    <div className="flex flex-col min-h-0" data-theme-gallery="popover">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 shrink-0 px-4 pt-3.5 pb-3 border-b border-[color:var(--line-1)]">
        <div className="min-w-0">
          <div className="font-mono text-[11px] uppercase tracking-[0.16em] text-ash">{previewName ? "正在预览" : `主题 · ${THEMES.length}`}</div>
          <div className="text-[16px] leading-5 font-semibold text-halo truncate" aria-live="polite">{previewName ?? currentName}</div>
        </div>
        <div className="ml-auto flex gap-0.5 p-0.5 rounded-md border border-[color:var(--line-2)]" role="group" aria-label="明暗模式">
          {(["dark", "light"] as const).map(m => (
            <button key={m} type="button" onClick={() => onMode(m)} aria-pressed={mode === m}
              className={"flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded text-[13px] font-semibold " +
                (mode === m ? "bg-[color:var(--surface-3)] text-halo" : "text-ash hover:text-halo")}>
              {m === "dark" ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
              {m === "dark" ? "深色" : "浅色"}
            </button>
          ))}
        </div>
      </div>
      <div ref={list} role="listbox" aria-label="主题列表" onKeyDown={onKey}
        className="overflow-y-auto overscroll-contain min-h-0 px-4 pt-1 pb-4">
        {sections.map(s => {
          return (
            <section key={s.id} role="group" aria-label={`${s.name} · ${s.items.length}`} className="pt-3">
              <h3 className="flex items-baseline gap-2 mb-2 font-mono text-[11px] tracking-[0.12em] text-ash">
                {s.name}<span className="text-pewter">{s.items.length}</span>
                <span aria-hidden className="flex-1 h-px self-center bg-[color:var(--line-1)]" />
              </h3>
              <div className="grid gap-2.5" style={{gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 136px), 1fr))"}}>
                {s.items.map(t => (
                  <ThemeCard key={t.id} theme={t} mode={mode} selected={t.id === current}
                    previewed={t.id === previewing} focusable={t.id === focusId}
                    onPick={() => onPick(t.id)} onPreview={() => {setFocusId(t.id); onPreview(t.id)}} />
                ))}
              </div>
            </section>
          )
        })}
      </div>
      <div className="shrink-0 px-4 py-2.5 border-t border-[color:var(--line-1)] font-mono text-[11px] text-pewter flex flex-wrap gap-x-4 gap-y-1">
        <span>悬停或方向键预览</span><span>Enter 选用</span><span>Esc 保留 {currentName}</span>
      </div>
    </div>
  )
}

export function ThemePicker() {
  const [choice, setChoice] = useState<Choice>(() => {
    const el = document.documentElement
    return {theme: themeById(el.dataset.theme || DEFAULT_THEME).id, mode: el.dataset.mode === "light" ? "light" : "dark"}
  })
  const [open, setOpen] = useState(false)
  const [place, setPlace] = useState<Place | null>(null)
  const [previewing, setPreviewing] = useState<string | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const snap = useRef<RootSnapshot | null>(null)

  const preview = useCallback((id: string) => {
    snap.current ??= snapshotRoot()
    previewChoice(id, choice.mode)
    setPreviewing(id)
  }, [choice.mode])

  const endPreview = useCallback(() => {
    setPreviewing(null)
    if (!snap.current) return
    restoreRoot(snap.current)
    snap.current = null
  }, [])

  const close = useCallback((refocus: boolean) => {
    endPreview()
    setOpen(false)
    if (refocus) trigger.current?.focus()
  }, [endPreview])

  const pick = useCallback((theme: string, mode: Mode) => {
    cancelPreviewAnnouncement()
    snap.current = null
    setPreviewing(null)
    applyChoice(theme, mode)
    setChoice({theme: themeById(theme).id, mode})
  }, [])

  const measure = useCallback(() => {
    const r = trigger.current?.getBoundingClientRect()
    if (!r) return
    const vw = window.innerWidth, vh = window.innerHeight
    const width = Math.min(800, Math.max(240, vw - 24))
    const left = Math.min(Math.max(12, r.right - width), Math.max(12, vw - 12 - width))
    const top = Math.max(8, r.bottom + 10)
    setPlace({top, left, width, maxHeight: Math.max(200, vh - top - 12)})
  }, [])

  useLayoutEffect(() => {if (open) measure()}, [open, measure])

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node
      if (box.current?.contains(t) || panel.current?.contains(t)) return
      close(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {e.preventDefault(); e.stopPropagation(); close(true)}
    }
    const onFocusIn = (e: FocusEvent) => {
      const t = e.target as Node
      if (box.current?.contains(t) || panel.current?.contains(t)) return
      close(false)
    }
    const onScroll = (e: Event) => {
      if (panel.current?.contains(e.target as Node)) return
      close(false)
    }
    document.addEventListener("mousedown", onDown)
    document.addEventListener("keydown", onKey)
    document.addEventListener("focusin", onFocusIn)
    window.addEventListener("scroll", onScroll, true)
    window.addEventListener("resize", measure)
    return () => {
      document.removeEventListener("mousedown", onDown)
      document.removeEventListener("keydown", onKey)
      document.removeEventListener("focusin", onFocusIn)
      window.removeEventListener("scroll", onScroll, true)
      window.removeEventListener("resize", measure)
    }
  }, [open, close, measure])

  useEffect(() => {
    if (!open || !place) return
    const id = requestAnimationFrame(() => {
      const el = panel.current?.querySelector<HTMLElement>('[data-theme-card][aria-selected="true"]')
      el?.focus({preventScroll: true})
      el?.scrollIntoView({block: "center"})
    })
    return () => cancelAnimationFrame(id)
  }, [open, place])

  useEffect(() => () => {if (snap.current) restoreRoot(snap.current)}, [])

  const name = themeById(choice.theme).name
  return (
    <div ref={box} className="relative flex items-center gap-2 shrink-0" data-theme-picker="popover">
      <button ref={trigger} type="button" onClick={() => open ? close(false) : setOpen(true)}
        aria-expanded={open} aria-haspopup="dialog" aria-label={`选择主题，当前 ${name}`}
        title="选择主题与明暗模式"
        className={"flex items-center gap-1.5 min-h-[36px] px-2 rounded-md text-[13px] font-semibold " +
          (open ? "text-halo bg-[color:var(--surface-3)]" : "text-ash hover:text-halo")}>
        <PaletteIcon className="w-4 h-4 shrink-0" strokeWidth={1.6} />
        <span className="hidden md:inline max-w-[130px] truncate">{name}</span>
        <ChevronDown className={"w-3.5 h-3.5 transition-transform " + (open ? "rotate-180" : "")} strokeWidth={1.8} />
      </button>
      <button type="button" onClick={() => pick(choice.theme, choice.mode === "dark" ? "light" : "dark")}
        className="flex items-center justify-center w-9 h-9 rounded-md text-ash hover:text-halo hover:bg-[color:var(--surface-3)]"
        aria-label={choice.mode === "dark" ? "切换为浅色模式" : "切换为深色模式"}
        title={choice.mode === "dark" ? "切换为浅色" : "切换为深色"}>
        {choice.mode === "dark" ? <Sun className="w-4 h-4" strokeWidth={1.6} /> : <Moon className="w-4 h-4" strokeWidth={1.6} />}
      </button>

      {open && place && createPortal(
        <div ref={panel} role="dialog" aria-label="选择主题" aria-modal="false"
          onPointerLeave={endPreview}
          className="glass-raised fixed z-[80] flex flex-col overflow-hidden rounded-xl"
          style={{top: place.top, left: place.left, width: place.width, maxHeight: place.maxHeight}}>
          <ThemeGallery current={choice.theme} previewing={previewing} mode={choice.mode}
            onPick={id => {pick(id, choice.mode); close(false); trigger.current?.focus()}}
            onPreview={preview} onMode={mode => pick(choice.theme, mode)} />
        </div>,
        document.body,
      )}
    </div>
  )
}
