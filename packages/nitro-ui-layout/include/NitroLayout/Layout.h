#pragma once

#include <stdbool.h>
#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct NLNode* NLNodeRef;

typedef enum NLConstraintMode {
  NLMeasureUndefined = 0,
  NLMeasureExactly = 1,
  NLMeasureAtMost = 2,
} NLConstraintMode;

// With NLPercent, a value of 50 means 50%.
typedef enum NLLengthUnit { NLPoint, NLPercent } NLLengthUnit;
typedef enum NLEdge { NLLeft, NLRight, NLTop, NLBottom } NLEdge;
typedef enum NLFlexDirection { NLColumn, NLRow, NLRowReverse, NLColumnReverse } NLFlexDirection;
typedef enum NLFlexWrap { NLNoWrap, NLWrap, NLWrapReverse } NLFlexWrap;
typedef enum NLAlignment { NLAlignAuto, NLAlignStretch, NLAlignStart, NLAlignEnd, NLAlignCenter, NLAlignBaseline } NLAlignment;
typedef enum NLJustification {
  NLJustifyStart,
  NLJustifyCenter,
  NLJustifyEnd,
  NLJustifySpaceBetween,
  NLJustifySpaceAround,
  NLJustifySpaceEvenly
} NLJustification;
typedef enum NLPositionType { NLAbsolute, NLRelative, NLStatic } NLPositionType;

typedef enum NLOverflow { NLOverflowVisible, NLOverflowHidden, NLOverflowScroll } NLOverflow;

typedef struct NLSize {
  float width, height;
} NLSize;
typedef struct NLFrame {
  float x, y, width, height;
} NLFrame;
typedef struct NLInsets {
  float top, right, bottom, left;
} NLInsets;
typedef NLSize (*NLMeasureCallback)(void* context, float width, NLConstraintMode widthMode, float height, NLConstraintMode heightMode);
typedef void (*NLFrameCallback)(void* context, float x, float y, float width, float height);

// Bind these calls to the selected provider inside the Android runtime library.
#if defined(__ELF__)
#pragma GCC visibility push(hidden)
#endif

// A native view owns its node. Parent and sibling links are non-owning.
NLNodeRef NLCreate(float pixelsPerPoint);
// Unlike the other calls, NLDestroy can run on any thread: NitroUI destroys a node when its owning view is released,
// for example on fbjni's destructor thread on Android, while the main thread lays out other nodes. NitroUI makes no
// further call for the node, but the node can still have a parent and children.
void NLDestroy(NLNodeRef node);
void NLSetScale(NLNodeRef node, float pixelsPerPoint);
void NLSetMeasureCallback(NLNodeRef node, void* context, NLMeasureCallback callback);
void NLSetFrameCallback(NLNodeRef node, void* context, NLFrameCallback callback);
void NLMarkDirty(NLNodeRef node);
bool NLIsDirty(NLNodeRef node);
NLInsets NLGetInsets(NLNodeRef node);
NLFrame NLGetFrame(NLNodeRef node);

NLNodeRef NLNodeFromHandle(double pointerBits);
NLNodeRef NLNullNode(void);
NLNodeRef NLParent(NLNodeRef node);
NLNodeRef NLFirstChild(NLNodeRef node);
NLNodeRef NLNextSibling(NLNodeRef node);
size_t NLChildCount(NLNodeRef node);
void NLAppendChild(NLNodeRef parent, NLNodeRef child);
void NLInsertBefore(NLNodeRef parent, NLNodeRef child, NLNodeRef before);
void NLRemoveChild(NLNodeRef parent, NLNodeRef child);

// NaN denotes an intrinsic viewport dimension. Apply immediately after solving.
void NLSolve(NLNodeRef root, float width, float height);
void NLApplyLayout(NLNodeRef root);
// For a native view whose content changed size outside a JS layout pass. Finds the root above `node` and, if it is
// dirty, solves it with the viewport of its last solve and applies the result. Does nothing for a clean root and for
// one that has not been solved yet.
void NLLayoutIfNeeded(NLNodeRef node);

// Dimensions, flex basis, insets and margins take NaN for auto.
void NLSetWidth(NLNodeRef node, float value, NLLengthUnit unit);
void NLSetHeight(NLNodeRef node, float value, NLLengthUnit unit);
// Width divided by height. NaN removes the ratio.
void NLSetAspectRatio(NLNodeRef node, float ratio);
// NaN clears a minimum or maximum size constraint.
void NLSetMinWidth(NLNodeRef node, float value, NLLengthUnit unit);
void NLSetMaxWidth(NLNodeRef node, float value, NLLengthUnit unit);
void NLSetMinHeight(NLNodeRef node, float value, NLLengthUnit unit);
void NLSetMaxHeight(NLNodeRef node, float value, NLLengthUnit unit);
void NLSetFlexGrow(NLNodeRef node, float value);
void NLSetFlexShrink(NLNodeRef node, float value);
void NLSetFlexBasis(NLNodeRef node, float points);
void NLSetFlexDirection(NLNodeRef node, NLFlexDirection direction);
void NLSetFlexWrap(NLNodeRef node, NLFlexWrap wrap);
void NLSetRowGap(NLNodeRef node, float value, NLLengthUnit unit);
void NLSetColumnGap(NLNodeRef node, float value, NLLengthUnit unit);
void NLSetJustifyContent(NLNodeRef node, NLJustification justification);
void NLSetAlignItems(NLNodeRef node, NLAlignment alignment);
void NLSetAlignSelf(NLNodeRef node, NLAlignment alignment);
void NLSetPositionType(NLNodeRef node, NLPositionType type);
void NLSetHidden(NLNodeRef node, bool hidden);
void NLSetOverflow(NLNodeRef node, NLOverflow value);
void NLSetInset(NLNodeRef node, NLEdge edge, float value, NLLengthUnit unit);
void NLSetMargin(NLNodeRef node, NLEdge edge, float value, NLLengthUnit unit);
void NLSetPadding(NLNodeRef node, NLEdge edge, float value, NLLengthUnit unit);
void NLSetBorder(NLNodeRef node, NLEdge edge, float points);

#if defined(__ELF__)
#pragma GCC visibility pop
#endif

#ifdef __cplusplus
}
#endif
